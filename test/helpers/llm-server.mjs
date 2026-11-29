// A local stand-in for the OpenAI-compatible and Anthropic HTTP APIs, so that the default test suite is
// deterministic, offline and needs no API key.
//
//   const llm = await startLlmServer();
//   llm.reply({ text: "Hello." }, { status: 401 });  // queue responses, used in order
//   ... point the code at llm.baseUrl ...
//   llm.requests   // [{ method, path, headers, body }]
//   await llm.close();
//
// A response is one of:
//   { text }                      success (the default is { text: "Hello there." })
//   { text, truncated: true }     stopped at the token limit (finish_reason "length" / stop_reason "max_tokens")
//   { empty: true }               success with empty content
//   { refusal: true }             the model declined (OpenAI `message.refusal` / Anthropic stop_reason "refusal")
//   { status, message }           an HTTP error with the provider's error body
//   { status, retryAfter }        ... with a `retry-after` header (seconds)
//   { status, body }              ... with this error body instead (for providers with their own format)
//   { malformed: true }           HTTP 200 whose body is not JSON
import { createServer } from "node:http";

const DEFAULT_RESPONSE = { text: "Hello there." };

function chatCompletion(body, response) {
  const content = response.empty || response.refusal ? null : response.text;
  return {
    id: "chatcmpl-fake",
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: body.model,
    choices: [
      {
        index: 0,
        message: {
          role: "assistant",
          content: content ?? (response.empty ? "" : null),
          refusal: response.refusal ? "I can't help with that." : null,
        },
        finish_reason: response.truncated ? "length" : "stop",
      },
    ],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  };
}

function anthropicMessage(body, response) {
  return {
    id: "msg_fake",
    type: "message",
    role: "assistant",
    model: body.model,
    content:
      response.empty || response.refusal
        ? []
        : [{ type: "text", text: response.text }],
    stop_reason: response.refusal
      ? "refusal"
      : response.truncated
        ? "max_tokens"
        : "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: 5 },
  };
}

function errorBody(path, status, message) {
  if (path.endsWith("/messages"))
    return {
      type: "error",
      error: {
        type: status >= 500 ? "api_error" : "invalid_request_error",
        message,
      },
    };
  return {
    error: { message, type: "invalid_request_error", param: null, code: null },
  };
}

const ROUTES = {
  "/v1/chat/completions": chatCompletion,
  "/v1/messages": anthropicMessage,
};

export async function startLlmServer() {
  const queue = [];
  const requests = [];

  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    let body = null;
    try {
      body = raw ? JSON.parse(raw) : null;
    } catch {
      body = raw;
    }
    requests.push({
      method: req.method,
      path: req.url,
      headers: req.headers,
      body,
    });

    const send = (
      status,
      payload,
      type = "application/json",
      extraHeaders = {},
    ) => {
      res.writeHead(status, { "content-type": type, ...extraHeaders });
      res.end(typeof payload === "string" ? payload : JSON.stringify(payload));
    };

    const route = ROUTES[req.url];
    if (req.method !== "POST" || !route)
      return send(
        404,
        errorBody(req.url, 404, `No route for ${req.method} ${req.url}`),
      );

    const response = queue.shift() ?? DEFAULT_RESPONSE;
    if (response.status)
      return send(
        response.status,
        response.body ??
          errorBody(req.url, response.status, response.message ?? "Fake error"),
        "application/json",
        response.retryAfter === undefined
          ? {}
          : { "retry-after": String(response.retryAfter) },
      );
    if (response.malformed) return send(200, "{ this is not json");
    return send(200, route(body, response));
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  return {
    origin: `http://127.0.0.1:${port}`,
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    reply(...responses) {
      queue.push(...responses);
    },
    clear() {
      queue.length = 0;
      requests.length = 0;
    },
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
