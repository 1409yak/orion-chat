import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import worker from "../src";

describe("orion-fcm-worker security & proxy routes", () => {
	it("returns online health JSON on GET /", async () => {
		const request = new Request("https://orion-fcm-worker.gaim.workers.dev/");
		const ctx = createExecutionContext();
		const response = await worker.fetch(request, env, ctx);
		await waitOnExecutionContext(ctx);
		expect(response.status).toBe(200);
		const body = await response.json();
		expect(body.status).toBe("online");
		expect(body.service).toBe("orion-fcm-worker");
	});

	it("returns full CORS headers on OPTIONS preflight", async () => {
		const request = new Request("https://orion-fcm-worker.gaim.workers.dev/api/upload", {
			method: "OPTIONS",
		});
		const ctx = createExecutionContext();
		const response = await worker.fetch(request, env, ctx);
		await waitOnExecutionContext(ctx);
		expect(response.status).toBe(204);
		expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
		expect(response.headers.get("Access-Control-Allow-Headers")).toContain("Authorization");
		expect(response.headers.get("Access-Control-Allow-Headers")).toContain("X-Upload-Content-Length");
	});

	it("rejects unauthenticated upload requests with 401 and CORS", async () => {
		const request = new Request("https://orion-fcm-worker.gaim.workers.dev/api/upload", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ filename: "test.png", base64: "AAAA" }),
		});
		const ctx = createExecutionContext();
		const response = await worker.fetch(request, env, ctx);
		await waitOnExecutionContext(ctx);
		expect(response.status).toBe(401);
		expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
	});

	it("rejects malformed bearer token on /api/bug-report with 401 and CORS", async () => {
		const request = new Request("https://orion-fcm-worker.gaim.workers.dev/api/bug-report", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: "Bearer not-a-jwt",
			},
			body: JSON.stringify({ message: "test bug" }),
		});
		const ctx = createExecutionContext();
		const response = await worker.fetch(request, env, ctx);
		await waitOnExecutionContext(ctx);
		expect(response.status).toBe(401);
		expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
	});

	it("validates fileId format on /download-file/:id", async () => {
		const request = new Request("https://orion-fcm-worker.gaim.workers.dev/download-file/bad");
		const ctx = createExecutionContext();
		const response = await worker.fetch(request, env, ctx);
		await waitOnExecutionContext(ctx);
		expect(response.status).toBe(400);
		expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
	});
});
