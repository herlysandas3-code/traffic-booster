const { ZodError } = require("zod");
const logger = require("../utils/logger");
const { AppError } = require("../utils/response");

function notFoundHandler(req, res) {
  res.status(404).json({
    success: false,
    message: "API endpoint not found.",
    code: "NOT_FOUND"
  });
}

// eslint-disable-next-line no-unused-vars
function errorHandler(error, req, res, next) {
  if (res.headersSent) {
    return next(error);
  }

  if (error instanceof ZodError) {
    return res.status(400).json({
      success: false,
      message: "Please check the submitted information.",
      code: "VALIDATION_ERROR",
      errors: error.issues.map((issue) => ({
        field: issue.path.join("."),
        message: issue.message
      }))
    });
  }

  if (error.type === "entity.parse.failed") {
    return res.status(400).json({
      success: false,
      message: "Request body must be valid JSON.",
      code: "INVALID_JSON"
    });
  }

  if (error instanceof AppError) {
    return res.status(error.statusCode).json({
      success: false,
      message: error.message,
      code: error.code
    });
  }

  if (error.code === "ER_DUP_ENTRY") {
    return res.status(409).json({
      success: false,
      message: "This record already exists.",
      code: "CONFLICT"
    });
  }

  logger.error(
    {
      err: error,
      method: req.method,
      path: req.path,
      requestId: req.id
    },
    "Unhandled request error"
  );

  return res.status(500).json({
    success: false,
    message: "An unexpected error occurred.",
    code: "INTERNAL_ERROR"
  });
}

module.exports = {
  notFoundHandler,
  errorHandler
};
