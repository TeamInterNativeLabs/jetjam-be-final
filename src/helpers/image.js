const directory = require('path')
const fs = require('fs')
const { removeUpload } = require('./storage')

const makeFolders = (() => {

    const uploadFolder = directory.join(__dirname, "../../uploads")

    if (!fs.existsSync(uploadFolder)) {
        fs.mkdirSync(uploadFolder)
    }

    const audioFolder = directory.join(__dirname, "../../uploads/audio")
    const imagesFolder = directory.join(__dirname, "../../uploads/images")
    const videosFolder = directory.join(__dirname, "../../uploads/videos")
    const zipsFolder = directory.join(__dirname, "../../uploads/zips")

    if (!fs.existsSync(audioFolder)) {
        fs.mkdirSync(audioFolder)
    }

    if (!fs.existsSync(imagesFolder)) {
        fs.mkdirSync(imagesFolder)
    }

    if (!fs.existsSync(videosFolder)) {
        fs.mkdirSync(videosFolder)
    }

    if (!fs.existsSync(zipsFolder)) {
        fs.mkdirSync(zipsFolder)
    }

})

// Deletes an uploaded file from the disk and, when S3 is configured, from S3.
const removeImage = ((path) => removeUpload(path))

module.exports = { removeImage, makeFolders }