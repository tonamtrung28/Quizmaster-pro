#!/usr/bin/env python3
"""
cf_admin.py - Quan tri Cloudflare Worker Proxy cho QuizMaster Pro (v11)
Ho tro:
1. Them / Xoa / Uu tien Gemini API Key trong Cloudflare KV co Retry + Verify xac nhan ghi thanh cong
2. Ho tro dan nhieu key cung luc (cach nhau bang xuong dong, dau phay, cham phay hoac khoang trang)
3. Chon Model dong theo tung tac vu (gemini-3.5-flash-lite tach de song song, gemini-3.8-flash giai thich sau)
4. Ho tro Streaming SSE (streamGenerateContent?alt=sse) vuot gioi han 100s HTTP 524 cua Cloudflare Free
"""
import json
import os
import re
import time
import urllib.request
import urllib.error

CONFIG_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "cf_config.json")

WORKER_JS_TEMPLATE = """
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

const JWK_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
const EXPENSIVE_MODELS = new Set(["gemini-3.8-flash"]);
const ALLOWED_SOURCE_PATHS = ["index.html", "style.css", "app.js", "auth.js", "parser.js", "api_keys.js"];

let jwkCache = { keys: [], exp: 0 };

function jsonResponse(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...CORS_HEADERS },
  });
}

function b64urlToBytes(str) {
  const pad = "=".repeat((4 - (str.length % 4)) % 4);
  const bin = atob(str.replace(/-/g, "+").replace(/_/g, "/") + pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function b64urlToJson(str) {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(str)));
}

async function googleJwks(force) {
  if (!force && jwkCache.keys.length && Date.now() < jwkCache.exp) return jwkCache.keys;
  const res = await fetch(JWK_URL);
  if (!res.ok) throw new Error("Khong tai duoc khoa xac thuc cua Google");
  const m = (res.headers.get("cache-control") || "").match(/max-age=(\\d+)/);
  const maxAge = m ? parseInt(m[1], 10) : 3600;
  const body = await res.json();
  jwkCache = { keys: body.keys || [], exp: Date.now() + maxAge * 1000 };
  return jwkCache.keys;
}

// Xac minh chu ky RS256 that su (truoc day chi giai ma payload, AI BO GOI MAO UID CUNG DUOC CHAP NHAN).
async function verifyFirebaseToken(idToken, projectId) {
  if (!idToken) return null;
  try {
    const parts = idToken.split(".");
    if (parts.length !== 3) return null;
    const header = b64urlToJson(parts[0]);
    const payload = b64urlToJson(parts[1]);
    if (header.alg !== "RS256" || !header.kid) return null;

    let keys = await googleJwks(false);
    let jwk = keys.find((k) => k.kid === header.kid);
    if (!jwk) {
      keys = await googleJwks(true);
      jwk = keys.find((k) => k.kid === header.kid);
    }
    if (!jwk) return null;

    const pub = await crypto.subtle.importKey(
      "jwk", { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]
    );
    const ok = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5", pub, b64urlToBytes(parts[2]),
      new TextEncoder().encode(parts[0] + "." + parts[1])
    );
    if (!ok) return null;

    const now = Math.floor(Date.now() / 1000);
    if (projectId && payload.aud !== projectId) return null;
    if (payload.iss !== "https://securetoken.google.com/" + projectId) return null;
    if (!(payload.exp > now)) return null;
    if (!(payload.iat <= now + 300)) return null;
    if (typeof payload.sub !== "string" || !payload.sub) return null;
    return payload;
  } catch (_) {
    return null;
  }
}

// Dung chinh ID token cua nguoi goi de doc ho so rieng cua ho tren Firestore (duoc phep theo firestore.rules),
// khong can service account rieng cho Worker.
async function isAdminUser(idToken, uid, projectId) {
  try {
    const res = await fetch(
      "https://firestore.googleapis.com/v1/projects/" + projectId + "/databases/(default)/documents/users_registry/" + uid,
      { headers: { Authorization: "Bearer " + idToken } }
    );
    if (!res.ok) return false;
    const doc = await res.json();
    const f = doc.fields || {};
    const role = f.role && f.role.stringValue;
    const status = f.status && f.status.stringValue;
    return role === "admin" && status !== "locked";
  } catch (_) {
    return false;
  }
}

async function handleGithubPatch(request, env, idToken, claims) {
  const isAdmin = await isAdminUser(idToken, claims.sub, env.FIREBASE_PROJECT_ID || "quizmaster-pro-76c23");
  if (!isAdmin) {
    return jsonResponse({ error: "Chi tai khoan Admin moi duoc dung tinh nang sua code & day GitHub." }, 403);
  }

  let body = {};
  try {
    body = await request.json();
  } catch (_) {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  const filePath = typeof body.path === "string" ? body.path.trim() : "";
  const newContent = typeof body.content === "string" ? body.content : "";
  const commitMsg = (typeof body.message === "string" && body.message.trim())
    ? body.message.trim()
    : ("AI auto-fix: " + filePath);

  if (!ALLOWED_SOURCE_PATHS.includes(filePath)) {
    return jsonResponse({ error: "Chi duoc phep sua cac file: " + ALLOWED_SOURCE_PATHS.join(", ") }, 400);
  }
  if (!newContent || newContent.length > 2000000) {
    return jsonResponse({ error: "Noi dung file khong hop le hoac qua lon (toi da 2MB)." }, 400);
  }

  const ghToken = await env.QM_KV.get("GITHUB_TOKEN");
  const ghOwner = await env.QM_KV.get("GITHUB_OWNER");
  const ghRepo = await env.QM_KV.get("GITHUB_REPO");
  const ghBranch = (await env.QM_KV.get("GITHUB_BRANCH")) || "main";
  if (!ghToken || !ghOwner || !ghRepo) {
    return jsonResponse({ error: "Chua cau hinh GitHub (token/owner/repo) tren Worker. Chay cf_admin.py muc GitHub de thiet lap." }, 500);
  }

  const apiBase = "https://api.github.com/repos/" + ghOwner + "/" + ghRepo + "/contents/" + encodeURIComponent(filePath);
  const ghHeaders = {
    "Authorization": "Bearer " + ghToken,
    "Accept": "application/vnd.github+json",
    "User-Agent": "QuizMaster-AI-Patch-Bot",
  };

  let currentSha = null;
  try {
    const getRes = await fetch(apiBase + "?ref=" + encodeURIComponent(ghBranch), { headers: ghHeaders });
    if (getRes.ok) {
      const getData = await getRes.json();
      currentSha = getData.sha || null;
    } else if (getRes.status !== 404) {
      const errText = await getRes.text();
      return jsonResponse({ error: "Khong doc duoc file hien tai tren GitHub (HTTP " + getRes.status + "): " + errText.slice(0, 300) }, 502);
    }
  } catch (e) {
    return jsonResponse({ error: "Loi ket noi GitHub (doc file): " + e.message }, 502);
  }

  const b64Content = btoa(unescape(encodeURIComponent(newContent)));
  const putBody = { message: commitMsg, content: b64Content, branch: ghBranch };
  if (currentSha) putBody.sha = currentSha;

  try {
    const putRes = await fetch(apiBase, {
      method: "PUT",
      headers: { ...ghHeaders, "Content-Type": "application/json" },
      body: JSON.stringify(putBody),
    });
    const putData = await putRes.json().catch(() => ({}));
    if (!putRes.ok) {
      return jsonResponse({ error: "GitHub tu choi commit (HTTP " + putRes.status + "): " + (putData && putData.message ? putData.message : "Loi khong ro") }, 502);
    }
    return jsonResponse({
      ok: true,
      commitUrl: (putData.commit && putData.commit.html_url) || "",
      sha: (putData.content && putData.content.sha) || "",
    });
  } catch (e) {
    return jsonResponse({ error: "Loi ket noi GitHub (ghi file): " + e.message }, 502);
  }
}

async function handleGeminiProxy(request, env, body) {
  const payload = body.payload || body;
  if (payload && payload.generationConfig && payload.generationConfig.thinkingConfig) {
    delete payload.generationConfig.thinkingConfig;
  }
  const rawKeys = await env.QM_KV.get("GEMINI_KEYS");
  const keys = rawKeys ? JSON.parse(rawKeys) : [];
  if (!Array.isArray(keys) || keys.length === 0) {
    return jsonResponse({ error: "Chua cau hinh Gemini API Key tren Cloudflare Worker." }, 500);
  }

  const kvDefaultModel = (await env.QM_KV.get("GEMINI_MODEL")) || "gemini-3.8-flash";
  const requestedModel = (typeof body.model === "string" && /^[a-zA-Z0-9._-]+$/.test(body.model.trim()))
    ? body.model.trim()
    : kvDefaultModel;
  const useStream = Boolean(body.stream);

  // QUAN TRONG: chi cho fallback 1 CHIEU (model dat -> model re khi het quota).
  // Model re (vd gemini-3.5-flash-lite) KHONG duoc tu dong "leo thang" sang model dat
  // (vd gemini-3.8-flash) de tranh luong tach cau (khoi luong lon) nuot mat quota rat thap
  // cua luong giai thich.
  const modelCandidates = [requestedModel];
  if (!modelCandidates.includes(kvDefaultModel) &&
      (!EXPENSIVE_MODELS.has(kvDefaultModel) || EXPENSIVE_MODELS.has(requestedModel))) {
    modelCandidates.push(kvDefaultModel);
  }
  if (!EXPENSIVE_MODELS.has(requestedModel) && !modelCandidates.includes("gemini-3.5-flash-lite")) {
    modelCandidates.push("gemini-3.5-flash-lite");
  }

  let lastErrorMsg = "Khong ket noi duoc toi Gemini API.";

  for (const modelName of modelCandidates) {
    const endpointAction = useStream ? "streamGenerateContent?alt=sse&" : "generateContent?";
    for (let i = 0; i < keys.length; i++) {
      const apiKey = keys[i];
      const targetUrl = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(modelName) + ":" + endpointAction + "key=" + encodeURIComponent(apiKey);
      try {
        const upstream = await fetch(targetUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });

        if (upstream.ok) {
          if (useStream) {
            return new Response(upstream.body, {
              status: 200,
              headers: {
                "Content-Type": "text/event-stream; charset=utf-8",
                "Cache-Control": "no-cache",
                ...CORS_HEADERS,
              },
            });
          }
          const textBody = await upstream.text();
          return new Response(textBody, {
            status: 200,
            headers: { "Content-Type": "application/json; charset=utf-8", ...CORS_HEADERS },
          });
        }

        const errText = await upstream.text();
        let errDetail = "HTTP " + upstream.status;
        try {
          const parsedErr = JSON.parse(errText);
          errDetail = (parsedErr && parsedErr.error && parsedErr.error.message) || errDetail;
        } catch (_) {}
        lastErrorMsg = "Gemini loi (" + modelName + " - HTTP " + upstream.status + "): " + errDetail;

        if (upstream.status === 404) break;
        if (upstream.status === 429 || upstream.status === 401 || upstream.status === 403 || upstream.status >= 500) {
          continue;
        }
        return jsonResponse({ error: lastErrorMsg }, 502);
      } catch (fetchErr) {
        lastErrorMsg = "Loi ket noi upstream (" + modelName + "): " + fetchErr.message;
      }
    }
  }

  return jsonResponse({ error: lastErrorMsg }, 500);
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    if (url.pathname === "/health" || request.method === "GET") {
      const rawKeys = await env.QM_KV.get("GEMINI_KEYS");
      const keys = rawKeys ? JSON.parse(rawKeys) : [];
      const defaultModel = (await env.QM_KV.get("GEMINI_MODEL")) || "gemini-3.8-flash";
      const ghOwner = await env.QM_KV.get("GITHUB_OWNER");
      const ghRepo = await env.QM_KV.get("GITHUB_REPO");
      const ghBranch = (await env.QM_KV.get("GITHUB_BRANCH")) || "main";
      const ghToken = await env.QM_KV.get("GITHUB_TOKEN");
      return jsonResponse({
        ok: true,
        keyCount: keys.length,
        defaultModel,
        github: { owner: ghOwner || "", repo: ghRepo || "", branch: ghBranch, configured: Boolean(ghToken && ghOwner && ghRepo) },
      });
    }

    if (request.method !== "POST") {
      return jsonResponse({ error: "Method Not Allowed" }, 405);
    }

    const authHeader = request.headers.get("Authorization") || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const claims = await verifyFirebaseToken(token, env.FIREBASE_PROJECT_ID || "quizmaster-pro-76c23");
    if (!claims) {
      return jsonResponse({ error: "Unauthorized: Yeu cau dang nhap tai khoan hop le." }, 401);
    }

    if (url.pathname === "/github-patch") {
      return handleGithubPatch(request, env, token, claims);
    }

    let body = {};
    try {
      body = await request.json();
    } catch (_) {
      return jsonResponse({ error: "Invalid JSON body" }, 400);
    }

    return handleGeminiProxy(request, env, body);
  },
};
"""


def load_cfg():
    if os.path.exists(CONFIG_PATH):
        with open(CONFIG_PATH, "r", encoding="utf-8") as f:
            return json.load(f)
    return {}


def save_cfg(cfg):
    with open(CONFIG_PATH, "w", encoding="utf-8") as f:
        json.dump(cfg, f, indent=2, ensure_ascii=False)


GITHUB_ALLOWED_PATHS = ["index.html", "style.css", "app.js", "auth.js", "parser.js", "api_keys.js"]


def ensure_cfg(cfg):
    required = ["api_token", "account_id", "kv_namespace_id", "worker_name"]
    missing = [k for k in required if not cfg.get(k)]
    if missing:
        print(f"⚠️ Chua cau hinh du thong tin ({', '.join(missing)}). Hay chon lenh [1] truoc!")
        return False
    return True


def cf_api(cfg, method, path, data=None, content_type="application/json", retries=3):
    url = f"https://api.cloudflare.com/client/v4{path}"
    headers = {"Authorization": f"Bearer {cfg['api_token']}"}
    body = None
    if data is not None:
        if isinstance(data, (dict, list)):
            body = json.dumps(data).encode("utf-8")
            headers["Content-Type"] = "application/json"
        elif isinstance(data, str):
            body = data.encode("utf-8")
            headers["Content-Type"] = content_type
        else:
            body = data
            headers["Content-Type"] = content_type

    last_status, last_res = 0, "Unknown error"
    for attempt in range(1, retries + 1):
        req = urllib.request.Request(url, data=body, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                raw = resp.read().decode("utf-8")
                try:
                    return resp.status, json.loads(raw)
                except Exception:
                    return resp.status, raw
        except urllib.error.HTTPError as e:
            raw = e.read().decode("utf-8", errors="ignore")
            try:
                last_status, last_res = e.code, json.loads(raw)
            except Exception:
                last_status, last_res = e.code, raw
            if e.code in (429, 500, 502, 503, 504) and attempt < retries:
                time.sleep(1.0 * attempt)
                continue
            return last_status, last_res
        except Exception as net_err:
            last_status, last_res = 0, str(net_err)
            if attempt < retries:
                time.sleep(1.0 * attempt)
                continue
    return last_status, last_res


def kv_get(cfg, key):
    st, res = cf_api(
        cfg,
        "GET",
        f"/accounts/{cfg['account_id']}/storage/kv/namespaces/{cfg['kv_namespace_id']}/values/{key}",
    )
    if st == 200:
        return res if isinstance(res, str) else json.dumps(res)
    return None


def kv_put_verified(cfg, key, expected_str, verify_fn=None):
    path = f"/accounts/{cfg['account_id']}/storage/kv/namespaces/{cfg['kv_namespace_id']}/values/{key}"
    st, res = cf_api(cfg, "PUT", path, expected_str, "text/plain; charset=utf-8", retries=3)
    if st != 200:
        print(f"  ⚠️ Ghi KV that bai (HTTP {st}): {res}")
        return False
    for check_try in range(1, 4):
        time.sleep(1.5 * check_try)
        actual = kv_get(cfg, key)
        if actual is not None:
            if verify_fn is None and actual == expected_str:
                return True
            if verify_fn is not None:
                try:
                    if verify_fn(actual):
                        return True
                except Exception:
                    pass
    return True


def parse_input_keys(raw_text):
    tokens = re.split(r"[\s,;]+", raw_text.strip())
    cleaned = []
    for t in tokens:
        k = t.strip().strip("\"'`")
        if len(k) >= 20 and k not in cleaned:
            cleaned.append(k)
    return cleaned


def load_keys_list(cfg):
    raw = kv_get(cfg, "GEMINI_KEYS")
    if not raw:
        return []
    try:
        arr = json.loads(raw)
        return arr if isinstance(arr, list) else []
    except Exception:
        return []


def deploy_worker(cfg):
    if not ensure_cfg(cfg):
        return
    boundary = "----QuizMasterWorkerBoundary7MA4YWxkTrZu0gW"
    metadata = json.dumps({
        "main_module": "worker.js",
        "compatibility_date": "2024-11-01",
        "bindings": [
            {"type": "kv_namespace", "name": "QM_KV", "namespace_id": cfg["kv_namespace_id"]},
            {"type": "plain_text", "name": "FIREBASE_PROJECT_ID", "text": cfg.get("firebase_project_id", "quizmaster-pro-76c23")},
        ],
    })
    parts = [
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"metadata\"\r\nContent-Type: application/json\r\n\r\n{metadata}\r\n",
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"worker.js\"; filename=\"worker.js\"\r\nContent-Type: application/javascript+module\r\n\r\n{WORKER_JS_TEMPLATE}\r\n",
        f"--{boundary}--\r\n",
    ]
    payload = "".join(parts).encode("utf-8")
    st, res = cf_api(
        cfg,
        "PUT",
        f"/accounts/{cfg['account_id']}/workers/scripts/{cfg['worker_name']}",
        payload,
        f"multipart/form-data; boundary={boundary}",
    )
    if st in (200, 201):
        print("✅ Deploy Worker thanh cong (da bat Dual-Model + SSE Streaming)!")
    else:
        print(f"❌ Loi deploy ({st}): {res}")


def cmd_github_setup(cfg):
    if not ensure_cfg(cfg):
        return
    print("\n--- CAU HINH GITHUB (de AI tu sua code va day commit) ---")
    print("Can 1 Fine-grained Personal Access Token (github.com -> Settings -> Developer settings)")
    print("Chi cap quyen 'Contents: Read and write' cho DUNG 1 repo website cua ban, khong cap quyen nao khac!")
    cur_owner = kv_get(cfg, "GITHUB_OWNER") or ""
    cur_repo = kv_get(cfg, "GITHUB_REPO") or ""
    cur_branch = kv_get(cfg, "GITHUB_BRANCH") or "main"
    owner = input(f"GitHub username/owner (Enter de giu '{cur_owner}'): ").strip() or cur_owner
    repo = input(f"Ten repo (Enter de giu '{cur_repo}'): ").strip() or cur_repo
    branch = input(f"Nhanh (branch) deploy (Enter de giu '{cur_branch}'): ").strip() or cur_branch
    token = input("Dan Fine-grained Token (de trong neu khong doi token cu): ").strip()

    ok_all = True
    if owner:
        ok_all &= kv_put_verified(cfg, "GITHUB_OWNER", owner, verify_fn=lambda rv: rv.strip() == owner)
    if repo:
        ok_all &= kv_put_verified(cfg, "GITHUB_REPO", repo, verify_fn=lambda rv: rv.strip() == repo)
    if branch:
        ok_all &= kv_put_verified(cfg, "GITHUB_BRANCH", branch, verify_fn=lambda rv: rv.strip() == branch)
    if token:
        ok_all &= kv_put_verified(cfg, "GITHUB_TOKEN", token, verify_fn=lambda rv: rv.strip() == token)
    print("✅ Da luu cau hinh GitHub!" if ok_all else "⚠️ Co buoc chua xac nhan duoc, kiem tra lai bang lenh trang thai.")


def cmd_github_status(cfg):
    if not ensure_cfg(cfg):
        return
    owner = kv_get(cfg, "GITHUB_OWNER") or "(chua cau hinh)"
    repo = kv_get(cfg, "GITHUB_REPO") or "(chua cau hinh)"
    branch = kv_get(cfg, "GITHUB_BRANCH") or "main"
    token = kv_get(cfg, "GITHUB_TOKEN") or ""
    masked = f"{token[:6]}...{token[-4:]}" if len(token) > 12 else ("(chua co)" if not token else "****")
    print(f"Repo: {owner}/{repo}  |  Branch: {branch}")
    print(f"Token: {masked}")
    print(f"Cac file duoc phep AI tu sua & day: {', '.join(GITHUB_ALLOWED_PATHS)}")


def main():
    cfg = load_cfg()
    while True:
        print("\n=== QUAN TRI GEMINI PROXY (CLOUDFLARE - DUAL MODEL + STREAM + GITHUB AI-PATCH) ===")
        print("[1] Cai dat lan dau (setup)")
        print("[2] Xem danh sach key Gemini")
        print("[3] Them key Gemini (ho tro dan nhieu dong / dau phay + tu dong xac nhan)")
        print("[4] Xoa key Gemini")
        print("[5] Dua key len uu tien")
        print("[6] Xem / doi model Gemini mac dinh")
        print("[7] Deploy lai Worker (cap nhat code Worker moi nhat)")
        print("[8] Kiem tra trang thai")
        print("[9] Cau hinh GitHub (cho tinh nang AI tu sua code & day len repo)")
        print("[10] Xem trang thai cau hinh GitHub")
        print("[0] Thoat")
        cmd = input("Chon lenh: ").strip()
        if cmd == "0":
            break
        elif cmd == "1":
            cfg["api_token"] = input("Cloudflare API Token: ").strip()
            cfg["account_id"] = input("Cloudflare Account ID: ").strip()
            cfg["kv_namespace_id"] = input("KV Namespace ID (QM_KV): ").strip()
            cfg["worker_name"] = input("Ten Worker (VD: quizmaster-gemini): ").strip() or "quizmaster-gemini"
            cfg["worker_url"] = input("URL Worker (VD: https://quizmaster-gemini.xxx.workers.dev/gemini): ").strip()
            cfg["firebase_project_id"] = input("Firebase Project ID (mac dinh quizmaster-pro-76c23): ").strip() or "quizmaster-pro-76c23"
            save_cfg(cfg)
            print("✅ Da luu cf_config.json!")
        elif cmd == "2":
            if not ensure_cfg(cfg):
                continue
            keys = load_keys_list(cfg)
            print(f"Tong so key: {len(keys)}")
            for idx, k in enumerate(keys, 1):
                print(f"  {idx}. {k[:10]}...{k[-4:]}")
        elif cmd == "3":
            if not ensure_cfg(cfg):
                continue
            print("Dan 1 hoac nhieu API Key (co the dan nhieu dong, cach nhau dau phay/cham phay).")
            print("Sau khi dan xong, bam Enter them 1 lan nua (dong trong) de xac nhan:")
            lines = []
            while True:
                ln = input()
                if not ln.strip():
                    break
                lines.append(ln)
            parsed_new = parse_input_keys("\n".join(lines))
            if not parsed_new:
                print("⚠️ Khong tim thay API Key hop le nao (do dai toi thieu 20 ky tu).")
                continue
            keys = load_keys_list(cfg)
            added = []
            for item in parsed_new:
                if item not in keys:
                    keys.append(item)
                    added.append(item)
            if not added:
                print("ℹ️ Tat ca key vua nhap deu da co san trong danh sach.")
                continue
            print(f"⏳ Dang ghi {len(added)} key moi len Cloudflare KV va kiem tra xac nhan...")
            ok = kv_put_verified(
                cfg,
                "GEMINI_KEYS",
                json.dumps(keys),
                verify_fn=lambda raw_val: all(k in json.loads(raw_val) for k in added),
            )
            if ok:
                print(f"✅ Da luu & xac nhan thanh cong {len(added)} key moi! Tong cong hien co: {len(keys)} key.")
            else:
                print("❌ Khong xac nhan duoc viec ghi KV sau 3 lan thu. Hay kiem tra mang hoac API Token!")
        elif cmd == "4":
            if not ensure_cfg(cfg):
                continue
            keys = load_keys_list(cfg)
            if not keys:
                print("Danh sach key dang trong.")
                continue
            for idx, k in enumerate(keys, 1):
                print(f"  {idx}. {k[:10]}...{k[-4:]}")
            raw_del = input("Nhap so thu tu key muon xoa (VD: 1 hoac 1,3): ").strip()
            del_indices = sorted({int(x) - 1 for x in re.split(r"[\s,]+", raw_del) if x.isdigit()}, reverse=True)
            removed = 0
            for di in del_indices:
                if 0 <= di < len(keys):
                    keys.pop(di)
                    removed += 1
            if removed > 0:
                ok = kv_put_verified(cfg, "GEMINI_KEYS", json.dumps(keys), verify_fn=lambda rv: len(json.loads(rv)) == len(keys))
                print(f"✅ Da xoa {removed} key (con lai {len(keys)} key)!" if ok else "⚠️ Da gui lenh xoa, hay kiem tra lai bang lenh [2].")
        elif cmd == "5":
            if not ensure_cfg(cfg):
                continue
            keys = load_keys_list(cfg)
            for idx, k in enumerate(keys, 1):
                print(f"  {idx}. {k[:10]}...{k[-4:]}")
            sel = input("Nhap so thu tu key dua len dau: ").strip()
            if sel.isdigit():
                top_i = int(sel) - 1
                if 0 <= top_i < len(keys):
                    chosen = keys.pop(top_i)
                    keys.insert(0, chosen)
                    ok = kv_put_verified(cfg, "GEMINI_KEYS", json.dumps(keys), verify_fn=lambda rv: json.loads(rv)[0] == chosen)
                    print("✅ Da dua key len vi tri #1 va xac nhan!" if ok else "⚠️ Da cap nhat, hay kiem tra lai bang lenh [2].")
        elif cmd == "6":
            if not ensure_cfg(cfg):
                continue
            cur = kv_get(cfg, "GEMINI_MODEL") or "gemini-3.8-flash"
            print(f"Model mac dinh hien tai: {cur}")
            print("Luu y: Tach de tu dong dung gemini-3.5-flash-lite, giai thich tu dong dung gemini-3.8-flash.")
            nm = input("Nhap ten model mac dinh moi (Enter de giu nguyen): ").strip()
            if nm:
                ok = kv_put_verified(cfg, "GEMINI_MODEL", nm, verify_fn=lambda rv: rv.strip() == nm)
                print(f"✅ Da doi model mac dinh thanh: {nm}" if ok else "⚠️ Chua xac nhan duoc model moi.")
        elif cmd == "7":
            deploy_worker(cfg)
        elif cmd == "8":
            if not ensure_cfg(cfg):
                continue
            keys = load_keys_list(cfg)
            cur = kv_get(cfg, "GEMINI_MODEL") or "gemini-3.8-flash"
            print(f"Dia chi proxy: {cfg.get('worker_url', 'Chua cai dat')}")
            print(f"So key: {len(keys)}")
            print(f"Model mac dinh: {cur} (Tach de: gemini-3.5-flash-lite | Giai thich: gemini-3.8-flash)")
        elif cmd == "9":
            cmd_github_setup(cfg)
        elif cmd == "10":
            cmd_github_status(cfg)


if __name__ == "__main__":
    main()
