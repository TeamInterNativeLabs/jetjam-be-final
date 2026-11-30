const multer = require("multer");
const fs = require("fs");
const path = require("path");

const upload = (folder) => {
    const instance = multer({
        storage: multer.diskStorage({
            destination: (req, file, cb) => {
                const dir = `./uploads/${folder}`;
                if (!fs.existsSync(dir)){
                    fs.mkdirSync(dir, { recursive: true });
                }
                cb(null, dir);
            },
            filename: (req, file, cb) => {
                // Split on the LAST dot so names like "Mr. Brightside.mp3"
                // keep their extension (".mp3"), not " Brightside".
                const ext = path.extname(file.originalname);
                const base = path.basename(file.originalname, ext);
                cb(null, base + "_" + new Date().getTime() + ext);
            },
        })
    })

    // Same API as multer (upload("images").single("image")), but errors such as
    // a full disk (ENOSPC) come back as JSON the admin can show, instead of
    // Express's default HTML error page.
    return {
        single: (field) => (req, res, next) => {
            instance.single(field)(req, res, (err) => {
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
