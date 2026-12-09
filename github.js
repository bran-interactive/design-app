(function (root) {
  const API = "https://api.github.com";

  function bytesFromBase64(text) {
    return Uint8Array.from(atob(text.replace(/\s/g, "")), (c) => c.charCodeAt(0));
  }
  function base64(text) {
    let s = "";
    new TextEncoder().encode(text).forEach((b) => { s += String.fromCharCode(b); });
    return btoa(s);
  }

  function encodePath(path) {
    return path.split("/").map(encodeURIComponent).join("/");
  }

  class GitHub {
    constructor(token, repo, branch) {
      this.token = token;
      this.repo = repo;
      this.branch = branch;
    }

    async call(method, path, body) {
      const headers = {
        Authorization: "Bearer " + this.token,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28"
      };
      if (body) headers["Content-Type"] = "application/json";
      const res = await fetch(API + path, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: "no-store" });
      if (!res.ok) {
        let detail = "";
        try { detail = (await res.json()).message || ""; } catch (e) { detail = ""; }
        const err = new Error(res.status + " " + (detail || res.statusText));
        err.status = res.status;
        throw err;
      }
      return res.status === 204 ? null : res.json();
    }

    r(path) {
      return "/repos/" + this.repo + path;
    }

    user() {
      return this.call("GET", "/user");
    }

    async head() {
      const ref = await this.call("GET", this.r("/git/ref/heads/" + encodeURIComponent(this.branch)));
      const commit = await this.call("GET", this.r("/git/commits/" + ref.object.sha));
      return { commit: ref.object.sha, tree: commit.tree.sha };
    }

    async tree(treeSha) {
      const t = await this.call("GET", this.r("/git/trees/" + treeSha + "?recursive=1"));
      const files = new Map();
      t.tree.forEach((e) => { if (e.type === "blob") files.set(e.path, { sha: e.sha, size: e.size, mode: e.mode }); });
      return files;
    }

    async blob(sha) {
      const b = await this.call("GET", this.r("/git/blobs/" + sha));
      return bytesFromBase64(b.content);
    }

    // The newest text of a file on the branch, with its blob sha: { text, sha }.
    async file(path) {
      const c = await this.call("GET", this.r("/contents/" + encodePath(path) + "?ref=" + encodeURIComponent(this.branch)));
      const bytes = c.encoding === "base64" && c.content ? bytesFromBase64(c.content) : await this.blob(c.sha);
      return { text: new TextDecoder().decode(bytes), sha: c.sha };
    }

    // The text of a file at a commit: { text, sha }, or null when the commit has no such file.
    async fileAt(path, commit) {
      let c;
      try { c = await this.call("GET", this.r("/contents/" + encodePath(path) + "?ref=" + encodeURIComponent(commit))); } catch (err) { if (err.status === 404) return null; throw err; }
      const bytes = c.encoding === "base64" && c.content ? bytesFromBase64(c.content) : await this.blob(c.sha);
      return { text: new TextDecoder().decode(bytes), sha: c.sha };
    }

    // One commit that writes several files ([{ path, text }]) on parent ({ commit, tree }), only when the branch is still
    // at parent: else a 409. Returns { commit, tree } of the new commit.
    async putFiles(files, parent, message) {
      const tree = await this.call("POST", this.r("/git/trees"), { base_tree: parent.tree, tree: files.map((f) => ({ path: f.path, mode: "100644", type: "blob", content: f.text })) });
      const commit = await this.call("POST", this.r("/git/commits"), { message, tree: tree.sha, parents: [parent.commit] });
      try {
        await this.call("PATCH", this.r("/git/refs/heads/" + encodeURIComponent(this.branch)), { sha: commit.sha, force: false });
      } catch (err) {
        if (err.status === 422) err.status = 409;
        throw err;
      }
      return { commit: commit.sha, tree: tree.sha };
    }

    // One commit that writes the file, only when the file on the branch still has the blob sha: else a 409.
    // Returns { commit, tree } of the new commit.
    async putFile(path, text, sha, message) {
      const res = await this.call("PUT", this.r("/contents/" + encodePath(path)), { message, content: base64(text), sha, branch: this.branch });
      return { commit: res.commit.sha, tree: res.commit.tree.sha };
    }
  }

  if (typeof module === "object" && module.exports) module.exports = GitHub;
  else root.GitHub = GitHub;
})(this);
