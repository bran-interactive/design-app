const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const net = require("node:net");
const serve = require("./serve.js");

function freePort() {
  return new Promise((ok) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => { const port = s.address().port; s.close(() => ok(port)); });
  });
}

function status(port, path) {
  return new Promise((ok, fail) => {
    http.get({ host: "127.0.0.1", port, path }, (res) => { res.resume(); ok(res.statusCode); }).on("error", fail);
  });
}

test("a path that cannot be decoded gets a 400, and the server still answers", async () => {
  const port = await freePort();
  const server = serve(port);
  await new Promise((ok) => server.on("listening", ok));
  try {
    assert.equal(await status(port, "/%FF"), 400);
    assert.equal(await status(port, "/app.js"), 200);
  } finally {
    await new Promise((ok) => server.close(ok));
  }
});
