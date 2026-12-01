(function () {
  const API = "https://api.github.com";

  function bytesFromBase64(text) {
    return Uint8Array.from(atob(text.replace(/\s/g, "")), (c) => c.charCodeAt(0));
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

    repoInfo() {
      return this.call("GET", this.r(""));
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

    async shaAt(path, commit) {
      try {
        const c = await this.call("GET", this.r("/contents/" + encodePath(path) + "?ref=" + commit));
        return Array.isArray(c) ? null : c.sha;
      } catch (err) {
        if (err.status === 404) return null;
        throw err;
      }
    }

    // The commit object only: the branch does not show it until moveRef.
    async makeCommit(head, entries, message) {
      const tree = await this.call("POST", this.r("/git/trees"), { base_tree: head.tree, tree: entries });
      const commit = await this.call("POST", this.r("/git/commits"), { message, tree: tree.sha, parents: [head.commit] });
      return { commit: commit.sha, tree: tree.sha };
    }

    // Fast forward only: 422 when the branch is not an ancestor of sha.
    moveRef(sha) {
      return this.call("PATCH", this.r("/git/refs/heads/" + encodeURIComponent(this.branch)), { sha, force: false });
    }

    // "ahead" or "identical": base is in the history of head. "behind" or "diverged": it is not.
    async compare(base, head) {
      return (await this.call("GET", this.r("/compare/" + base + "..." + head + "?per_page=1"))).status;
    }

    commits(path, page) {
      const q = "?sha=" + encodeURIComponent(this.branch) + "&per_page=30&page=" + (page || 1) + (path ? "&path=" + encodeURIComponent(path) : "");
      return this.call("GET", this.r("/commits" + q));
    }

    commit(sha) {
      return this.call("GET", this.r("/commits/" + sha));
    }
  }

  window.GitHub = GitHub;
})();
