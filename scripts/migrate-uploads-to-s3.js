// Copies everything in ./uploads to the S3 bucket in S3_BUCKET, keeping the same paths
// (uploads/images/x.jpg -> s3://bucket/uploads/images/x.jpg), so nothing in the
// database has to change. Safe to run again: files already in S3 are skipped.
//
//   node scripts/migrate-uploads-to-s3.js                 DRY RUN: counts what would be copied
//   node scripts/migrate-uploads-to-s3.js --apply         copies, then checks every file in S3
//   node scripts/migrate-uploads-to-s3.js --delete-local  deletes local files, but only ones
//                                                         that are in S3 with the same size
require('dotenv').config()
const fs = require('fs')
const path = require('path')
const { HeadObjectCommand } = require('@aws-sdk/client-s3')
const { Upload } = require('@aws-sdk/lib-storage')
const { s3, contentType } = require('../src/helpers/storage')

const ROOT = path.join(__dirname, '..')
const BUCKET = process.env.S3_BUCKET
const APPLY = process.argv.includes('--apply')
const DELETE_LOCAL = process.argv.includes('--delete-local')
const CONCURRENCY = 4
const log = (...a) => console.log(...a)
const gb = (n) => (n / 1024 ** 3).toFixed(2) + ' GB'

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) return walk(p)
    return e.isFile() ? [p] : []
})

const s3Size = async (key) => {
    for (let i = 0; i < 3; i++) {
        try {
            const r = await s3().send(new HeadObjectCommand({ Bucket: BUCKET, Key: key }))
            return r.ContentLength
        } catch (e) {
            if (e.name === 'NotFound' || e.$metadata?.httpStatusCode === 404) return null
            if (i === 2) throw e
        }
    }
}

// Runs fn over items, CONCURRENCY at a time
const pool = async (items, fn) => {
    let next = 0
    await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
        while (next < items.length) await fn(items[next++])
    }))
}

;(async () => {
    if (!BUCKET) throw new Error('S3_BUCKET is not set in .env')
    const dir = path.join(ROOT, 'uploads')
    const files = walk(dir).map((p) => ({
        p,
        key: path.relative(ROOT, p).split(path.sep).join('/'),
        size: fs.statSync(p).size,
    }))
    const total = files.reduce((n, f) => n + f.size, 0)
    log(`Bucket: ${BUCKET} (${process.env.AWS_REGION || 'eu-north-1'})`)
    log(`Mode: ${DELETE_LOCAL ? 'DELETE LOCAL COPIES' : APPLY ? 'APPLY (copying to S3)' : 'DRY RUN (no changes)'}`)
    log(`Local files: ${files.length}, ${gb(total)}\n`)

    // What is already in S3?
    const todo = []
    let inS3 = 0, checked = 0
    await pool(files, async (f) => {
        f.remote = await s3Size(f.key)
        if (f.remote === f.size) inS3++
        else todo.push(f)
        if (++checked % 500 === 0) log(`  ...checked ${checked}/${files.length}`)
    })
    const todoBytes = todo.reduce((n, f) => n + f.size, 0)
    log(`Already in S3: ${inS3}`)
    log(`Not in S3 yet (or different size): ${todo.length}, ${gb(todoBytes)}`)

    if (DELETE_LOCAL) {
        if (todo.length) {
            log(`\n${todo.length} file(s) are not in S3 yet, e.g. ${todo.slice(0, 5).map((f) => f.key).join(', ')}`)
            log('Nothing was deleted. Run with --apply first.')
            process.exit(1)
        }
        let freed = 0
        for (const f of files) {
            fs.unlinkSync(f.p)
            freed += f.size
        }
        log(`\nDeleted ${files.length} local files, freed ${gb(freed)}. They are served from S3 now.`)
        process.exit(0)
    }

    if (!APPLY) {
        log('\nNothing was changed. Run again with --apply to copy these files to S3.')
        process.exit(0)
    }

    let done = 0, doneBytes = 0, failed = 0
    const started = Date.now()
    await pool(todo, async (f) => {
        try {
            await new Upload({
                client: s3(),
                params: { Bucket: BUCKET, Key: f.key, Body: fs.createReadStream(f.p), ContentType: contentType(f.key) },
                queueSize: 2,
            }).done()
            done++
            doneBytes += f.size
            if (done % 50 === 0 || f.size > 100 * 1024 ** 2) {
                const mins = (Date.now() - started) / 60000
                log(`  ${done}/${todo.length} files, ${gb(doneBytes)} of ${gb(todoBytes)} (${mins.toFixed(1)} min)`)
            }
        } catch (e) {
            failed++
            log(`  FAILED ${f.key}: ${e.message}`)
        }
    })
    log(`\nCopied ${done} files (${gb(doneBytes)}), failed ${failed}.`)

    // Check every file once more
    let bad = 0
    await pool(files, async (f) => {
        if ((await s3Size(f.key)) !== f.size) {
            bad++
            log(`  MISSING OR WRONG SIZE IN S3: ${f.key}`)
        }
    })
    log(bad ? `\nCheck: ${bad} file(s) are not in S3 correctly. Run --apply again.` : `\nCheck: all ${files.length} files are in S3 with the right size.`)
    process.exit(bad || failed ? 1 : 0)
})().catch((e) => {
    console.error('ERROR:', e.name, e.message)
    process.exit(1)
})
