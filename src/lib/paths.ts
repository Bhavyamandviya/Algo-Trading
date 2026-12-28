import path from "path";

/** Where downloaded prices are kept. Vercel's disk is read-only except /tmp, which lasts only as long as the server does; everything there can be downloaded again. */
export const DATA_DIR = process.env.VERCEL ? "/tmp/paper-desk" : path.join(process.cwd(), "data");
