// Local run of the app: node serve.js [port]
// Serves this folder on this computer only and gives the app the token of the gh CLI, so a local run asks for no login.
const http = require("http");
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");

const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".woff2": "font/woff2" };
const end = (res, status, body, type) => { res.writeHead(status, { "Content-Type": type || "text/plain; charset=utf-8", "Cache-Control": "no-store" }); res.end(body); };

function serve(port) {
  return http.createServer((req, res) => {
    // Only a page that this server served gets an answer: another site in the browser must not reach the token.
    const host = req.headers.host;
    if (host !== "localhost:" + port && host !== "127.0.0.1:" + port) return end(res, 403, "");
    let name;
    try { name = decodeURIComponent(new URL(req.url, "http://" + host).pathname); } catch (err) { return end(res, 400, ""); }
    if (name === "/token") {
      if (req.headers["sec-fetch-site"] !== "same-origin") return end(res, 403, "");
      return execFile("gh", ["auth", "token"], (err, out) => (err ? end(res, 404, "") : end(res, 200, out.trim())));
    }
    const file = path.join(__dirname, name.endsWith("/") ? name + "index.html" : name);
    if (!file.startsWith(__dirname + path.sep) || name.split("/").some((part) => part.startsWith("."))) return end(res, 404, "");
    fs.readFile(file, (err, body) => (err ? end(res, 404, "") : end(res, 200, body, types[path.extname(file)])));
  }).listen(port, "127.0.0.1");
}

if (require.main === module) {
  const port = Number(process.argv[2]) || 8780;
  serve(port).on("listening", () => console.log("http://localhost:" + port + "/"));
}
module.exports = serve;
