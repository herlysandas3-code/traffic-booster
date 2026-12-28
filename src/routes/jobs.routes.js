const express = require("express");
const { requireAuth } = require("../middleware/auth");
const { enqueueJob, listRecentJobs } = require("../jobs/job-queue");
const { asyncHandler, sendSuccess } = require("../utils/response");

const router = express.Router();

router.use(requireAuth);

router.get(
  "/",
  asyncHandler(async (req, res) => {
    const jobs = await listRecentJobs(20);
    return sendSuccess(res, { jobs });
  })
);

router.post(
  "/test",
  asyncHandler(async (req, res) => {
    const jobId = await enqueueJob({
      jobType: "system.noop",
      payload: {
        source: "dashboard",
        requestedBy: req.user.id
      }
    });

    return sendSuccess(
      res,
      {
        jobId,
        message:
          "Test job queued. The cron worker will process it on its next run."
      },
      201
    );
  })
);

module.exports = router;
