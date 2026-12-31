/* Downloads NSE's past end-of-day F&O files, one at a time, into data/nse-history/ (not in git).
   Safe to stop and start again. Usage: node scripts/fno-download.cjs [from] [to] */
const fs = require("fs"), path = require("path"); // eslint-disable-line @typescript-eslint/no-require-imports
const DIR = path.join(__dirname, "..", "data", "nse-history");
const [from = "2024-01-01", to = new Date(Date.now() - 864e5).toISOString().slice(0, 10)] = process.argv.slice(2);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  fs.mkdirSync(DIR, { recursive: true });
  const noFile = path.join(DIR, "no-file.json"), closed = new Set(fs.existsSync(noFile) ? JSON.parse(fs.readFileSync(noFile, "utf8")) : []);
  let got = 0, fails = 0;
  for (let t = Date.parse(from); t <= Date.parse(to); t += 864e5) {
    const d = new Date(t).toISOString().slice(0, 10), file = path.join(DIR, `${d}.zip`);
    if ([0, 6].includes(new Date(t).getUTCDay()) || closed.has(d) || fs.existsSync(file)) continue; // the app never trades weekend sessions
    let r;
    try {
      r = await fetch(`https://nsearchives.nseindia.com/content/fo/BhavCopy_NSE_FO_0_0_0_${d.replace(/-/g, "")}_F_0000.csv.zip`, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(60e3) });
      if (r.status === 404) { closed.add(d); fs.writeFileSync(noFile, JSON.stringify([...closed])); }
      else if (r.ok) { fs.writeFileSync(`${file}.part`, Buffer.from(await r.arrayBuffer())); fs.renameSync(`${file}.part`, file); got++; }
      else throw new Error(`HTTP ${r.status}`);
    } catch (e) {
      console.log(d, String(e.message ?? e));
      if (++fails > 8) { console.log("Too many failures, stopping."); process.exit(1); }
      await wait(15e3); t -= 864e5; continue;
    }
    if (got % 50 === 0) console.log(d, got);
    await wait(700);
  }
  console.log(`Done: ${got} downloaded, ${closed.size} weekdays without a file.`);
})();
