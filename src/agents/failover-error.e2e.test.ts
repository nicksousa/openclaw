import { describe, expect, it } from "vitest";
import {
  coerceToFailoverError,
  describeFailoverError,
  isTimeoutError,
  resolveFailoverReasonFromError,
} from "./failover-error.js";

describe("failover-error", () => {
  it("infers failover reason from HTTP status", () => {
    expect(resolveFailoverReasonFromError({ status: 402 })).toBe("billing");
    expect(resolveFailoverReasonFromError({ statusCode: "429" })).toBe("rate_limit");
    expect(resolveFailoverReasonFromError({ status: 403 })).toBe("auth");
    expect(resolveFailoverReasonFromError({ status: 408 })).toBe("timeout");
    expect(resolveFailoverReasonFromError({ status: 400 })).toBe("format");
  });

  it("infers rate_limit from 429 in response.status (Axios/Google SDK shape)", () => {
    expect(resolveFailoverReasonFromError({ response: { status: 429 } })).toBe("rate_limit");
    expect(resolveFailoverReasonFromError({ message: "Request failed", response: { status: 429 } })).toBe(
      "rate_limit",
    );
  });

  it("infers rate_limit from 429 in response.statusCode", () => {
    expect(resolveFailoverReasonFromError({ response: { statusCode: 429 } })).toBe("rate_limit");
  });

  it("infers rate_limit from nested response message when top-level message is generic", () => {
    const err = {
      message: "Request failed",
      response: {
        data: {
          error: { message: "429 Resource Exhausted" },
        },
      },
    };
    expect(resolveFailoverReasonFromError(err)).toBe("rate_limit");
  });

  it("infers rate_limit from cause when top-level message is empty", () => {
    const inner = new Error("resource_exhausted");
    const outer = Object.assign(new Error(""), { cause: inner });
    expect(resolveFailoverReasonFromError(outer)).toBe("rate_limit");
  });

  it("handles cyclic cause chains without hanging", () => {
    const err = new Error("");
    (err as Error & { cause?: unknown }).cause = err;
    expect(resolveFailoverReasonFromError(err)).toBeNull();
  });

  it("coerces error with only response.status 429 into FailoverError", () => {
    const err = Object.assign(new Error("Request failed"), { response: { status: 429 } });
    const coerced = coerceToFailoverError(err, { provider: "google", model: "gemini-2.0" });
    expect(coerced).not.toBeNull();
    expect(coerced?.reason).toBe("rate_limit");
    expect(coerced?.status).toBe(429);
    expect(coerced?.provider).toBe("google");
    expect(coerced?.model).toBe("gemini-2.0");
  });

  it("infers format errors from error messages", () => {
    expect(
      resolveFailoverReasonFromError({
        message: "invalid request format: messages.1.content.1.tool_use.id",
      }),
    ).toBe("format");
  });

  it("infers timeout from common node error codes", () => {
    expect(resolveFailoverReasonFromError({ code: "ETIMEDOUT" })).toBe("timeout");
    expect(resolveFailoverReasonFromError({ code: "ECONNRESET" })).toBe("timeout");
  });

  it("infers timeout from abort stop-reason messages", () => {
    expect(resolveFailoverReasonFromError({ message: "Unhandled stop reason: abort" })).toBe(
      "timeout",
    );
    expect(resolveFailoverReasonFromError({ message: "stop reason: abort" })).toBe("timeout");
    expect(resolveFailoverReasonFromError({ message: "reason: abort" })).toBe("timeout");
  });

  it("treats AbortError reason=abort as timeout", () => {
    const err = Object.assign(new Error("aborted"), {
      name: "AbortError",
      reason: "reason: abort",
    });
    expect(isTimeoutError(err)).toBe(true);
  });

  it("coerces failover-worthy errors into FailoverError with metadata", () => {
    const err = coerceToFailoverError("credit balance too low", {
      provider: "anthropic",
      model: "claude-opus-4-5",
    });
    expect(err?.name).toBe("FailoverError");
    expect(err?.reason).toBe("billing");
    expect(err?.status).toBe(402);
    expect(err?.provider).toBe("anthropic");
    expect(err?.model).toBe("claude-opus-4-5");
  });

  it("coerces format errors with a 400 status", () => {
    const err = coerceToFailoverError("invalid request format", {
      provider: "google",
      model: "cloud-code-assist",
    });
    expect(err?.reason).toBe("format");
    expect(err?.status).toBe(400);
  });

  it("describes non-Error values consistently", () => {
    const described = describeFailoverError(123);
    expect(described.message).toBe("123");
    expect(described.reason).toBeUndefined();
  });
});
