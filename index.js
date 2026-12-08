var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
var FILE_EXT = /\.(zip|rar|7z|tar|gz|xz|iso|exe|msi|apk|dmg|deb|rpm|pdf|docx?|xlsx?|pptx?|epub|mp4|mkv|avi|mov|webm|mp3|flac|wav|m4a|torrent|bin|img|jar)($|[?#&])/i;
var ASSET = /\.(css|js|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|json|xml)($|[?#])/i;

function headers(referer) {
  var h = { "User-Agent": UA };
  if (referer) h["Referer"] = referer;
  var c = gopeed.settings && gopeed.settings.cookie;
  if (c) h["Cookie"] = c;
  return h;
}

function absolute(link, base) {
  if (/^https?:\/\//i.test(link)) return link;
  var m = base.match(/^(https?:)\/\/([^\/?#]+)([^?#]*)/i);
  if (link.indexOf("//") === 0) return m[1] + link;
  var root = m[1] + "//" + m[2];
  if (link.charAt(0) === "/") return root + link;
  if (link.charAt(0) === "?") return root + (m[3] || "/") + link;
  var dir = (m[3] || "/").replace(/[^\/]*$/, "");
  var parts = (dir + link).split("/"), out = [];
  for (var i = 0; i < parts.length; i++) {
    if (parts[i] === "..") { if (out.length > 1) out.pop(); }
    else if (parts[i] !== ".") out.push(parts[i]);
  }
  return root + out.join("/");
}

function b64(s) {
  var abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  var out = "", buf = 0, bits = 0;
  s = s.replace(/=+$/, "");
  for (var i = 0; i < s.length; i++) {
    buf = ((buf << 6) | abc.indexOf(s.charAt(i))) & 0xffffff;
    bits += 6;
    if (bits >= 8) { bits -= 8; out += String.fromCharCode((buf >> bits) & 255); }
  }
  return out;
}

// يجمع الروابط المرشحة من الـ HTML ومن كود الجافاسكربت
function candidates(html, base) {
  var text = html.replace(/\\\//g, "/").replace(/\\u0026/gi, "&").replace(/&amp;/g, "&");
  var found = {}, m;

  function add(link, score) {
    link = link.trim();
    if (!link || /^(#|javascript:|mailto:|data:|blob:)/i.test(link)) return;
    var url = absolute(link, base).replace(/#.*$/, "");
    if (ASSET.test(url) || url === base) return;
    if (FILE_EXT.test(url)) score += 100;
    if (/download|\/dl\/|\/get\/|\/file\//i.test(url)) score += 30;
    if (score > 0 && !(found[url] >= score)) found[url] = score;
  }

  // وسوم الصفحة: روابط وأزرار
  var tag = /<(a|button|source|video|audio|iframe|div|span)\b([^>]*)>([^<]{0,80})/gi;
  while ((m = tag.exec(text))) {
    var attrs = m[2], label = attrs + " " + m[3];
    var bonus = 0;
    if (/\sdownload(\s|=|$)/i.test(attrs)) bonus += 60;
    if (/download|تحميل|تنزيل/i.test(label)) bonus += 40;
    var attr = /(href|src|data-url|data-href|data-link|data-download)\s*=\s*["']([^"']+)["']/gi, a;
    while ((a = attr.exec(attrs))) add(a[2], bonus);
  }

  // روابط مكتوبة داخل الكود
  var str = /["'`](https?:\/\/[^"'`\s<>]+|\/[^"'`\s<>]+\.[a-z0-9]{2,7}(\?[^"'`\s<>]*)?)["'`]/gi;
  while ((m = str.exec(text))) add(m[1], 5);

  // روابط مشفرة base64 (تبدأ بـ aHR0c)
  var enc = /aHR0c[A-Za-z0-9+\/]{10,}={0,2}/g;
  while ((m = enc.exec(text))) {
    var d = b64(m[0]);
    if (/^https?:\/\/\S+$/.test(d)) add(d, 50);
  }

  // تحويل تلقائي
  var red = /(?:http-equiv=["']refresh["'][^>]*url=|location(?:\.href)?\s*=\s*["'])([^"'>]+)/gi;
  while ((m = red.exec(text))) add(m[1], 45);

  return Object.keys(found).sort(function (x, y) { return found[y] - found[x]; });
}

function fileName(url, disposition) {
  var m = disposition && (disposition.match(/filename\*=[^']*''([^;]+)/i) || disposition.match(/filename="?([^";]+)"?/i));
  var name = m ? m[1] : url.split(/[?#]/)[0].split("/").pop();
  try { name = decodeURIComponent(name); } catch (e) {}
  return name.replace(/[\\\/:*?"<>|]/g, "_") || "download.bin";
}

async function probe(url, referer) {
  var r = await fetch(url, { method: "HEAD", headers: headers(referer) });
  var type = (r.headers.get("content-type") || "").toLowerCase();
  var disp = r.headers.get("content-disposition") || "";
  return {
    ok: r.status < 400,
    isPage: type.indexOf("text/html") >= 0 && disp.indexOf("attachment") < 0,
    disposition: disp,
    finalUrl: r.url || url
  };
}

async function search(page, referer, depth, seen) {
  seen[page] = true;
  var r = await fetch(page, { headers: headers(referer) });
  var list = candidates(await r.text(), r.url || page).slice(0, 12);
  var pages = [];
  for (var i = 0; i < list.length; i++) {
    try {
      var p = await probe(list[i], page);
      gopeed.logger.info("candidate: " + list[i] + " page=" + p.isPage);
      if (p.ok && !p.isPage) return { url: list[i], referer: page, name: fileName(p.finalUrl, p.disposition) };
      if (p.ok && /download|تحميل/i.test(list[i])) pages.push(list[i]);
    } catch (e) { gopeed.logger.warn(String(e)); }
  }
  // صفحة تحميل وسيطة
  for (var j = 0; depth > 0 && j < pages.length && j < 3; j++) {
    if (seen[pages[j]]) continue;
    var hit = await search(pages[j], page, depth - 1, seen);
    if (hit) return hit;
  }
  return null;
}

gopeed.events.onResolve(async function (ctx) {
  var page = ctx.req.url;
  var first = await probe(page);
  if (!first.isPage) return; // رابط ملف مباشر: اتركه لـ Gopeed

  var hit = await search(page, null, 2, {});
  if (!hit) throw new Error("Page Grabber: لم أجد رابط ملف في هذه الصفحة");

  ctx.res = {
    name: "",
    files: [{ name: hit.name, req: { url: hit.url, extra: { header: headers(hit.referer) } } }]
  };
});
