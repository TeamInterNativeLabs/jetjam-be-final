const express = require("express");
const router = express.Router();

const generalController = require("../controllers/general.controller");
const upload = require("../middlewares/upload.middleware");
const { AdminVerifier } = require("../middlewares/auth.middleware");

// AdminVerifier runs before upload() so files are only saved for logged-in admins.

router.post(
  "/upload-image",
  AdminVerifier,
  upload("images").single("image"),
  generalController.upload
);

router.post(
  "/upload-audio",
  AdminVerifier,
  upload("audio").single("file"),
  generalController.upload
);

router.post(
  "/upload-video",
  AdminVerifier,
  upload("videos").single("file"),
  generalController.upload
);

router.post(
  "/upload-zip",
  AdminVerifier,
  upload("zips").single("file"),
  generalController.upload
);

router.get("/get", generalController.getData);

router.get("/dashboard", generalController.getDashboard);

module.exports = router;
