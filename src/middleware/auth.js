const {
  SESSION_COOKIE,
  resolveSession
} = require("../services/session.service");
const { AppError } = require("../utils/response");

async function optionalAuth(req, res, next) {
  try {
    const token = req.cookies ? req.cookies[SESSION_COOKIE] : null;
    if (token) {
      const session = await resolveSession(token);
      if (session) {
        req.user = session.user;
        req.sessionToken = token;
      }
    }
    next();
  } catch (error) {
    next(error);
  }
}

function requireAuth(req, res, next) {
  if (!req.user) {
    next(new AppError(401, "Authentication is required.", "UNAUTHENTICATED"));
    return;
  }
  next();
}

module.exports = {
  optionalAuth,
  requireAuth
};
