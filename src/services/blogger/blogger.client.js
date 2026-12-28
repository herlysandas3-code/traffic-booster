const { AppError } = require("../../utils/response");

/**
 * Normalizes a website URL before storing it.
 * Adds https:// when the protocol is missing and removes trailing slashes.
 */
function normalizeWebsiteUrl(value) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new AppError(400, "Website URL is required.", "INVALID_URL");
  }

  let candidate = value.trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  let url;
  try {
    url = new URL(candidate);
  } catch (error) {
    throw new AppError(400, "Website URL is not valid.", "INVALID_URL");
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new AppError(
      400,
      "Website URL must start with https:// or http://.",
      "INVALID_URL"
    );
  }

  if (url.username || url.password) {
    throw new AppError(
      400,
      "Website URL must not contain a username or password.",
      "INVALID_URL"
    );
  }

  url.hash = "";
  const pathname = url.pathname.replace(/\/+$/, "");
  return `${url.protocol}//${url.host.toLowerCase()}${pathname}`;
}

/**
 * Builds a comparison key. Protocol, "www." and trailing slashes are ignored.
 * Example: https://www.Example.com/blog/ -> example.com/blog
 */
function blogIdentity(value) {
  if (typeof value !== "string" || value.trim().length === 0) {
    return "";
  }

  let candidate = value.trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  try {
    const url = new URL(candidate);
    const hostname = url.hostname.toLowerCase().replace(/^www\./, "");
    const pathname = url.pathname.replace(/\/+$/, "").toLowerCase();
    return `${hostname}${pathname}`;
  } catch (error) {
    return "";
  }
}

function findMatchingBlog(blogs, websiteUrl) {
  const target = blogIdentity(websiteUrl);
  if (!target) {
    return null;
  }
  return (
    blogs.find((blog) => blogIdentity(blog.url) === target) || null
  );
}

module.exports = {
  normalizeWebsiteUrl,
  blogIdentity,
  findMatchingBlog
};
