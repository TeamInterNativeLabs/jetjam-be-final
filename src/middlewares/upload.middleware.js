const multer = require("multer");
const fs = require("fs");
const { useS3, s3Storage, uploadFileName } = require("../helpers/storage");

const upload = (folder) => {
    // Built on first use, not when the routes load, so .env has been read by then.
    // With S3_BUCKET set, files stream straight to S3; otherwise they go to ./uploads.
    let instance;
    const getInstance = () => instance || (instance = multer({
        storage: useS3() ? s3Storage(folder) : multer.diskStorage({
            destination: (req, file, cb) => {
                const dir = `./uploads/${folder}`;
                if (!fs.existsSync(dir)){
                    fs.mkdirSync(dir, { recursive: true });
                }
                cb(null, dir);
            },
            filename: (req, file, cb) => {
                cb(null, uploadFileName(file.originalname));
            },
        })
    }));

    // Same API as multer (upload("images").single("image")), but errors such as
    // a full disk (ENOSPC) come back as JSON the admin can show, instead of
    // Express's default HTML error page.
    return {
        single: (field) => (req, res, next) => {
            getInstance().single(field)(req, res, (err) => {
                if (!err) return next();
                console.log("Upload Error :: ", err);
                const message = err.code === "ENOSPC"
                    ? "Upload failed: the server is out of disk space."
                    : `Upload failed: ${err.message}`;
                // Never 500 here: the admin app logs the user out on any 500 response.
                return res.status(err.code === "ENOSPC" ? 507 : 400).send({
                    success: false,
                    message,
                });
            });
        },
    };
}

module.exports = upload;
