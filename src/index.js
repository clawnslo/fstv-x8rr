import "./net.js";
import express from "express";
import cors from "cors";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import streamRoutes from "./routes/stream.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(join(__dirname, "..", "public")));

// Liveness probe: no scraper, no upstream fetch, no DB. Registered before the API
// router so a wedged scraper can never make the container look dead to the orchestrator.
app.get("/health", (_req, res) => res.json({ ok: true, service: "x8rr" }));

const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || "0.0.0.0";

app.use("/api", streamRoutes);

const server = app.listen(PORT, HOST, () => {
  console.log(`movies-api listening on ${HOST}:${PORT}`);
});

// Bound slow/malicious request headers. These cover the *request* only; response
// bodies (proxy playback) are streamed and must not be cut off by a response timeout.
server.headersTimeout = 20000;
server.requestTimeout = 20000;
