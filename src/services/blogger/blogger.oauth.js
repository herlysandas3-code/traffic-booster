const { google } = require("googleapis");
const env = require("../../config/env");

const MAX_BLOG_PAGES = 10;

function isConfigured() {
  return env.googleConfigured;
}

function createOAuthClient() {
  if (!isConfigured()) {
    throw new Error("Google OAuth is not configured.");
  }

  return new google.auth.OAuth2(
    env.GOOGLE_CLIENT_ID,
    env.GOOGLE_CLIENT_SECRET,
    env.GOOGLE_REDIRECT_URI
  );
}

function buildAuthUrl(state) {
  const client = createOAuthClient();
  return client.generateAuthUrl({
    access_type: "offline",
    scope: [env.GOOGLE_BLOGGER_SCOPE],
    prompt: "consent",
    include_granted_scopes: true,
    state
  });
}

async function exchangeCode(code) {
  const client = createOAuthClient();
  const { tokens } = await client.getToken(code);
  return tokens || {};
}

function createAuthorizedBlogger(tokens) {
  const client = createOAuthClient();
  client.setCredentials(tokens);
  return google.blogger({ version: "v3", auth: client });
}

async function listBlogs(tokens) {
  const blogger = createAuthorizedBlogger(tokens);
  const blogs = [];
  let pageToken;

  for (let page = 0; page < MAX_BLOG_PAGES; page += 1) {
    const response = await blogger.blogs.listByUser({
      userId: "self",
      maxResults: 100,
      ...(pageToken ? { pageToken } : {})
    });

    const items = (response.data && response.data.items) || [];
    blogs.push(...items);
    pageToken = response.data && response.data.nextPageToken;
    if (!pageToken) {
      break;
    }
  }

  return blogs;
}

async function getBlog(tokens, blogId) {
  const blogger = createAuthorizedBlogger(tokens);
  const response = await blogger.blogs.get({ blogId });
  return response.data || {};
}

module.exports = {
  isConfigured,
  buildAuthUrl,
  exchangeCode,
  listBlogs,
  getBlog
};
