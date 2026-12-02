// Where uploaded files live.
//
// Without S3_BUCKET in .env everything works as before: files are saved in ./uploads.
// With S3_BUCKET set:
//   - new uploads stream straight to S3 (nothing is written to the server disk)
//   - GET /uploads/<path> serves the local file if it is still on disk, otherwise
//     redirects to a short-lived signed S3 link, so every stored path keeps working
//   - deleting an album/video deletes its files from S3 too
// Files keep the same key in S3 as their path on disk, e.g. "uploads/images/x_123.jpg",
// so the paths already saved in the database don't change.
const fs = require('fs')
const path = require('path')
const { PassThrough } = require('stream')
const { S3Client, GetObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3')
const { Upload } = require('@aws-sdk/lib-storage')
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner')

const ROOT = path.join(__dirname, '../../')

const useS3 = () => !!process.env.S3_BUCKET

let client
const s3 = () => {
    if (!client) {
        client = new S3Client({
            region: process.env.AWS_REGION || 'eu-north-1',
            // S3_ENDPOINT is only for testing against an S3-compatible server (e.g. MinIO)
            ...(process.env.S3_ENDPOINT ? { endpoint: process.env.S3_ENDPOINT, forcePathStyle: true } : {}),
        })
    }
    return client
}

const TYPES = {
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif',
    '.webp': 'image/webp', '.svg': 'image/svg+xml', '.avif': 'image/avif', '.bmp': 'image/bmp', '.ico': 'image/x-icon',
    '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac',
    '.ogg': 'audio/ogg', '.flac': 'audio/flac',
    '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm',
    '.zip': 'application/zip', '.pdf': 'application/pdf',
}
const contentType = (name, fallback) =>
    TYPES[path.extname(name).toLowerCase()] || fallback || 'application/octet-stream'

// "uploads\\images\\a.jpg", "/uploads/images/a.jpg" -> "uploads/images/a.jpg".
// A bare filename (site settings store only the name) is looked up under `folder`.
// Returns null for anything that tries to leave the uploads folder.
const toKey = (p, folder) => {
    if (!p) return null
    let key = String(p).replace(/\\/g, '/').replace(/^\.?\/+/, '')
    if (!key.startsWith('uploads/')) key = folder ? `uploads/${folder}/${key}` : `uploads/${key}`
    key = path.posix.normalize(key)
    if (!key.startsWith('uploads/') || key.split('/').includes('..')) return null
    return key
}

const localPath = (key) => path.join(ROOT, key)

const uploadFileName = (originalname) => {
    // Split on the LAST dot so names like "Mr. Brightside.mp3" keep ".mp3".
    const ext = path.extname(originalname)
    const base = path.basename(originalname, ext)
    return base + '_' + new Date().getTime() + ext
}

// multer storage engine that streams the upload to S3 without touching the disk
const s3Storage = (folder) => ({
    _handleFile(req, file, cb) {
        const filename = uploadFileName(file.originalname)
        const key = `uploads/${folder}/${filename}`
        let size = 0
        const body = new PassThrough()
        body.on('data', (chunk) => { size += chunk.length })
        file.stream.on('error', (e) => body.destroy(e))
        file.stream.pipe(body)
        new Upload({
            client: s3(),
            params: {
                Bucket: process.env.S3_BUCKET,
                Key: key,
                Body: body,
                ContentType: contentType(filename, file.mimetype),
            },
        }).done()
            .then(() => cb(null, { path: key, filename, size, destination: `uploads/${folder}` }))
            .catch((e) => cb(Object.assign(new Error(`could not save the file to storage (${e.name || e.message})`), { cause: e })))
    },
    _removeFile(req, file, cb) {
        s3().send(new DeleteObjectCommand({ Bucket: process.env.S3_BUCKET, Key: file.path }))
            .then(() => cb(null), cb)
    },
})

// Deletes an uploaded file from the disk and, when S3 is on, from S3. Never throws.
const removeUpload = (p, folder) => {
    const key = toKey(p, folder)
    if (!key) return
    try {
        if (fs.existsSync(localPath(key))) fs.unlinkSync(localPath(key))
    } catch (e) {
        console.log('[storage] could not delete local file', key, e.message)
    }
    if (useS3()) {
        s3().send(new DeleteObjectCommand({ Bucket: process.env.S3_BUCKET, Key: key }))
            .catch((e) => console.log('[storage] could not delete from S3', key, e.message))
    }
}

// Opens an uploaded file for reading: the local copy if there is one, otherwise S3.
// Returns { stream, size } or null if the file doesn't exist anywhere.
const openUpload = async (p, folder) => {
    const key = toKey(p, folder)
    if (!key) return null
    const local = localPath(key)
    if (fs.existsSync(local)) {
        return { stream: fs.createReadStream(local), size: fs.statSync(local).size }
    }
    if (!useS3()) return null
    try {
        const r = await s3().send(new GetObjectCommand({ Bucket: process.env.S3_BUCKET, Key: key }))
        return { stream: r.Body, size: r.ContentLength }
    } catch (e) {
        if (e.name === 'NoSuchKey' || e.$metadata?.httpStatusCode === 404) return null
        throw e
    }
}

// A signed link to an S3 object. The signing time is rounded down to the hour, so
// the same file gets the same link for an hour and browsers can cache it.
const signedUrl = (key) => {
    const hour = new Date(Math.floor(Date.now() / 3600000) * 3600000)
    return getSignedUrl(s3(), new GetObjectCommand({ Bucket: process.env.S3_BUCKET, Key: key }), {
        expiresIn: 2 * 3600,
        signingDate: hour,
    })
}

// Express middleware for /uploads, placed after express.static: files still on the
// disk are served by express.static; anything else is redirected to S3.
const serveFromS3 = async (req, res, next) => {
    if (!useS3() || (req.method !== 'GET' && req.method !== 'HEAD')) return next()
    let key
    try {
        key = toKey('uploads' + decodeURIComponent(req.path))
    } catch {
        return res.status(400).send('Bad file path')
    }
    if (!key) return res.status(400).send('Bad file path')
    try {
        const url = await signedUrl(key)
        res.set('Cache-Control', 'public, max-age=600')
        return res.redirect(302, url)
    } catch (e) {
        console.log('[storage] could not sign', key, e.message)
        return next()
    }
}

module.exports = {
    useS3, s3, s3Storage, removeUpload, openUpload, serveFromS3,
    toKey, contentType, uploadFileName,
}
