import { expect, test } from "@playwright/test";
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { createServer, type Server, type ServerResponse } from "node:http";

let server: Server;
let url: string;
let progressStream: ServerResponse | undefined;

const sse = (name: string, data: object) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;


test.beforeAll(async () => {
  const result = await build({
    stdin: {
      contents: `
        import {useState} from "react";
        import {createRoot} from "react-dom/client";
        import AssistantPanel from "./app/components/AssistantPanel";
        import AssistantIndexStatus from "./app/components/AssistantIndexStatus";
        function Workspace() {
          const [projectId, setProjectId] = useState("alpha");
          const language = new URLSearchParams(location.search).get("lang") === "en" ? "en" : "es";
          return <>
            <button onClick={() => setProjectId("beta")}>Switch project</button>
            <AssistantIndexStatus key={projectId} id="invoice" projectId={projectId} language="es" />
            <AssistantPanel projectId={projectId} language={language} role={location.search.includes("editor=1") ? "editor" : "admin"} canBudget canDocuments canNotes canExpenses onOpenBudget={() => {}} />
          </>;
        }
        createRoot(document.getElementById("root")).render(<Workspace />);
      `,
      resolveDir: process.cwd(), loader: "tsx",
    },
    bundle: true, write: false, platform: "browser", jsx: "automatic",
  });
  server = createServer((request, response) => {
    if (request.url === "/assistant.css") {
      response.setHeader("Content-Type", "text/css");
      response.end(readFileSync("app/globals.css", "utf8"));
    } else if (request.url === "/assistant.js") {
      response.setHeader("Content-Type", "text/javascript");
      response.end(result.outputFiles[0].text);
    } else if (request.method === "POST" && request.url === "/api/assistant/chat") {
      request.resume();
      response.writeHead(200, { "Content-Type": "text/event-stream" });
      progressStream = response;
      response.write(sse("status", { state: "documents" }));
    } else {
      response.setHeader("Content-Type", "text/html; charset=utf-8");
      const style = request.url?.includes("visual=1") ? '<link rel="stylesheet" href="/assistant.css">' : "";
      response.end('<html lang="es">' + style + '<div id="root"></div><script src="/assistant.js"></script></html>');
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

test.afterAll(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
});

test("shows live assistant steps before the answer arrives", async ({ page }) => {
  await page.route("**/api/assistant/documents**", (route) => route.fulfill({ json: { status: "ready" } }));
  await page.route("**/api/assistant/conversations**", (route) => route.fulfill({ json: { conversations: [] } }));
  await page.goto(url);
  await page.getByRole("button", { name: "Abrir asistente del proyecto" }).click();
  await page.getByRole("textbox").fill("¿Hay un comprobante por ₡40.000?");
  try {
    await page.getByRole("button", { name: "Enviar mensaje" }).click();
    const documents = page.getByText("Buscando en documentos y comprobantes…");
    await expect(documents).toBeVisible();
    progressStream!.write(sse("status", { state: "budget" }));
    const budget = page.getByText("Consultando el presupuesto…");
    await expect(budget).toBeVisible();
    await expect(documents).toHaveCount(0);
    progressStream!.end(sse("text_delta", { delta: "Encontré el comprobante." }) + sse("done", { messageId: "answer" }));
    await expect(page.getByText("Encontré el comprobante.")).toBeVisible();
    await expect(budget).toHaveCount(0);
    await expect(page.getByRole("textbox")).toBeEnabled();
  } finally {
    progressStream?.end();
    progressStream = undefined;
  }
});

test("recovers the saved invoice answer when the chat stream ends before delivery", async ({ page }) => {
  const prompt = "¿Hay un comprobante por ₡40.000?";
  const text = "Encontré un comprobante por ₡40.000.";
  let modelRequests = 0;
  let historyReads = 0;
  await page.route("**/api/assistant/conversations**", (route) => {
    const requested = new URL(route.request().url()).searchParams.get("id");
    if (requested !== "saved-invoice") return route.fulfill({ json: { conversations: [] } });
    historyReads++;
    return route.fulfill({ json: { conversation: { id: requested, run: null, messages: [
      { role: "user", id: "saved-request", text: prompt },
      { role: "user", id: "another-request", text: "Otra consulta" },
      { role: "assistant", id: "saved-answer", replyTo: "saved-request", text, citations: [{ id: "invoice", kind: "document", label: "Factura de prueba.pdf", href: "/api/files?id=invoice&project=alpha" }] },
    ] } } });
  });
  await page.route("**/api/assistant/chat", (route) => {
    modelRequests++;
    return route.fulfill({ contentType: "text/event-stream", body:
      sse("conversation", { id: "saved-invoice" }) + sse("user_message", { id: "saved-request" }) + sse("status", { state: "verifying" }),
    });
  });
  await page.goto(url);
  await page.getByRole("button", { name: "Abrir asistente del proyecto" }).click();
  await page.getByRole("textbox").fill(prompt);
  await page.getByRole("button", { name: "Enviar mensaje" }).click();
  await expect(page.getByText(text)).toBeVisible();
  await page.getByText(/Fuentes/).click();
  await expect(page.getByText("Factura de prueba.pdf", { exact: true })).toBeVisible();
  await expect(page.getByText("El asistente no pudo completar la solicitud. Inténtalo de nuevo.")).toHaveCount(0);
  expect(modelRequests).toBe(1);
  expect(historyReads).toBe(1);
});

test("resumes the selected plan, retries explicitly and saves the private visualization", async ({ page }) => {
  const thread = "image-thread";
  const href = "/api/assistant/images?projectId=alpha&conversationId=image-thread&id=render";
  const goal = { id: "request", role: "user", text: "Generá una fachada a partir del plano.", createdAt: "2026-01-01" };
  const render = { id: "render", role: "assistant", text: "Visualización conceptual", createdAt: "2026-01-01",
    image: { name: "Plan.pdf", pages: [1, 3, 4, 5, 7], references: [1, 3, 4, 5, 7], model: "gemini-3-pro-image", href, canSave: true } };
  let run: { id: string; revision: number; active: boolean; completed: []; imageWorkflow?: boolean; pending: object } | null = {
    id: "run", revision: 1, active: true, completed: [], imageWorkflow: true,
    pending: { kind: "input", question: "¿Qué plano querés usar?", options: [{ id: "document:plan", label: "Plan.pdf · Documents", suggested: true }] },
  };
  let requests = 0;
  const conversation = () => ({ id: thread, messages: run ? [goal] : [goal, render], run });
  await page.route("**/api/assistant/documents**", route => route.fulfill({ json: { status: "ready" } }));
  await page.route("**/api/assistant/conversations**", route => {
    const id = new URL(route.request().url()).searchParams.get("id");
    return route.fulfill({ json: id ? { conversation: conversation() } : { conversations: [{ id: thread, title: "Fachada", lastMessage: "", updatedAt: "2026-01-01" }] } });
  });
  let completeSelection!: () => void;
  const inFlight = new Promise<void>(resolve => { completeSelection = resolve; });
  await page.route("**/api/assistant/runs", async route => {
    requests++;
    if (requests === 1) {
      expect(route.request().postDataJSON()).toMatchObject({ action: "answer", answer: "document:plan", revision: 1 });
      await inFlight;
      run = { id: "run", revision: 2, active: true, completed: [], imageWorkflow: true, pending: { kind: "retry", question: "No se pudo generar la visualización." } };
    } else {
      expect(route.request().postDataJSON()).toMatchObject({ action: "retry", revision: 2 });
      run = null;
    }
    return route.fulfill({ json: { conversation: conversation() } });
  });
  await page.route("**/api/assistant/images**", route => {
    if (route.request().method() === "POST") {
      expect(route.request().postDataJSON()).toMatchObject({ projectId: "alpha", id: "render", conversationId: thread, folderId: "concepts" });
      return route.fulfill({ json: { id: "assistant-render" } });
    }
    return route.fulfill({ contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jGZ0AAAAASUVORK5CYII=", "base64") });
  });
  await page.route("**/api/aesthetics", route => route.fulfill({ json: { folders: [{ id: "concepts", name: "Ideas", kind: "images", parentId: null }] } }));
  async function openConversation() {
    await page.getByRole("button", { name: "Abrir asistente del proyecto" }).click();
    await page.getByRole("button", { name: "Historial", exact: true }).click();
    await page.getByRole("button", { name: "Fachada", exact: true }).click();
  }
  await page.goto(url);
  await openConversation();
  expect(requests).toBe(0);
  await page.reload();
  await openConversation();
  await page.getByRole("button", { name: "Plan.pdf · Documents · Último usado" }).click();
  try {
    await expect(page.getByText("Abriendo el plano elegido…")).toBeVisible();
  } finally {
    completeSelection();
  }
  await expect(page.getByText("No se pudo generar la visualización.")).toBeVisible();
  await page.getByRole("button", { name: "Reintentar acción" }).click();
  await expect(page.getByRole("img", { name: /Visualización conceptual/ })).toBeVisible();
  await expect(page.getByText(/1, 3, 4, 5, 7/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Descargar" })).toHaveAttribute("href", href + "&download=1");
  await page.getByRole("button", { name: "Guardar en Estética" }).click();
  await page.getByRole("combobox", { name: "Carpeta de imágenes" }).selectOption("concepts");
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Guardada en Estética" })).toBeVisible();
  expect(requests).toBe(2);
});

test("shows the attachment status and retries only after an explicit action", async ({ page }) => {
  let queued = false;
  await page.route("**/api/assistant/documents**", async (route) => {
    if (route.request().method() === "POST") {
      expect(route.request().postDataJSON()).toMatchObject({ id: "invoice", projectId: "alpha", action: "index" });
      queued = true;
      return route.fulfill({ status: 202, json: { status: "pending", canRetry: true } });
    }
    expect(new URL(route.request().url()).searchParams.get("projectId")).toBe("alpha");
    return route.fulfill({ json: { status: queued ? "ready" : "failed", canRetry: true } });
  });
  await page.goto(url);
  await expect(page.getByText("Falló la indexación para el asistente")).toBeVisible();
  expect(queued).toBe(false);
  await page.getByRole("button", { name: "Reintentar" }).click();
  await expect(page.getByText("Listo para el asistente")).toBeVisible();
});

test("discards a pending response on project change and opens only the new project's citation", async ({ page }) => {
  let releaseFirst!: () => void;
  const pending = new Promise<void>((resolve) => { releaseFirst = resolve; });
  await page.route("**/api/assistant/documents**", (route) => route.fulfill({ json: { status: "ready" } }));
  await page.route("**/api/assistant/conversations**", (route) => route.fulfill({ json: { conversations: [] } }));
  await page.route("**/api/assistant/chat", async (route) => {
    const { projectId, conversationId } = route.request().postDataJSON();
    expect(conversationId).toBeNull();
    if (projectId === "alpha") await pending;
    const text = projectId === "alpha" ? "Private Alpha amount" : "Private Beta amount";
    const citation = { id: "invoice", kind: "document", label: "Factura · p. 2", href: `/api/files?id=invoice&preview=pdf&project=${projectId}#page=2` };
    await route.fulfill({
      contentType: "text/event-stream",
      body: `event: text_delta\ndata: ${JSON.stringify({ delta: text })}\n\nevent: citation\ndata: ${JSON.stringify(citation)}\n\n`,
    }).catch((error) => { if (projectId !== "alpha") throw error; });
  });
  const open = page.getByRole("button", { name: "Abrir asistente del proyecto" });
  const ask = async () => {
    await page.getByRole("textbox").fill("¿Cuánto dice la factura?");
    const sent = page.waitForRequest("**/api/assistant/chat");
    await page.getByRole("button", { name: "Enviar mensaje" }).click();
    return (await sent).postDataJSON();
  };
  await page.goto(url);
  await open.click();
  expect(await ask()).toMatchObject({ projectId: "alpha" });
  await page.getByRole("button", { name: "Switch project" }).click();
  await open.click();
  releaseFirst();
  expect(await ask()).toMatchObject({ projectId: "beta" });
  await expect(page.getByText("Private Beta amount")).toBeVisible();
  await expect(page.getByText("Private Alpha amount")).toHaveCount(0);
  await page.locator(".assistant-sources summary").click();
  await expect(page.getByRole("link", { name: /Factura · p. 2/ })).toHaveAttribute("href", /project=beta#page=2$/);
});

test("restores a pending app action and submits a versioned choice after reload", async ({ page }) => {
  let saved = {
    id: "pending-thread", title: "Vincular comprobante",
    messages: [{ id: "question", role: "assistant", text: "Encontré dos pagos.", createdAt: "" }],
    run: { id: "pending-run", revision: 4, active: true, completed: [] as object[], pending: {
      kind: "input", question: "¿Cuál pago querés usar?",
      options: [{ id: "first-payment", label: "Primer pago" }, { id: "second-payment", label: "Segundo pago" }],
    } as object | null },
  };
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/assistant/documents**", (route) => route.fulfill({ json: { status: "ready" } }));
  await page.route("**/api/assistant/conversations**", (route) => route.fulfill({ json: new URL(route.request().url()).searchParams.has("id")
    ? { conversation: saved } : { conversations: [{ id: saved.id, title: saved.title, lastMessage: "Encontré dos pagos.", updatedAt: "" }] } }));
  await page.route("**/api/assistant/runs", async (route) => {
    const input = route.request().postDataJSON();
    expect(input).toMatchObject({ id: "pending-run", revision: 4, action: "answer", answer: "second-payment" });
    saved = { ...saved, run: { ...saved.run, revision: 5, active: false, pending: null, completed: [{ tool: "attachReceipt", id: "second-payment", href: "/projects/alpha/expenses?expenseTab=payments&expenseRecord=second-payment" }] } };
    await route.fulfill({ json: { conversation: saved } });
  });
  const reopen = async () => {
    await page.getByRole("button", { name: "Abrir asistente del proyecto" }).click();
    await page.getByRole("button", { name: "Historial", exact: true }).click();
    await page.getByRole("button", { name: /^Vincular comprobante/ }).click();
  };
  await page.goto(url);
  await reopen();
  await expect(page.getByText("¿Cuál pago querés usar?")).toBeVisible();
  await page.reload();
  await reopen();
  await page.getByRole("button", { name: "Segundo pago" }).click();
  await expect(page.getByRole("link", { name: "Vínculo del comprobante" })).toHaveAttribute("href", /expenseRecord=second-payment&lang=es$/);
});

test("shows a blocked invoice preview once and waits for an explicit resume", async ({ page }) => {
  const question = "La API de Google Sheets está desactivada. No guardé cambios.";
  const conversation = { id: "thread", title: "Factura pendiente", lastMessage: question,
    messages: [{ id: "warning", role: "assistant", text: question, createdAt: "" }],
    run: { id: "invoice", active: true, completed: [], revision: 3, pending: { kind: "continue", question } } };
  const requests: unknown[] = [];
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/assistant/conversations**", route => route.fulfill({
    json: new URL(route.request().url()).searchParams.has("id") ? { conversation } : { conversations: [conversation] },
  }));
  await page.route("**/api/assistant/runs", route => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ json: { conversation } });
  });
  await page.goto(url);
  await page.getByRole("button", { name: "Abrir asistente del proyecto" }).click();
  await page.getByRole("button", { name: "Historial", exact: true }).click();
  await page.getByRole("button", { name: /^Factura pendiente/ }).click();
  await expect(page.getByText(question, { exact: true })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Cancelar acciones pendientes" })).toBeEnabled();
  expect(requests).toHaveLength(0);
  await page.getByRole("button", { name: "Retomar acciones" }).click();
  await expect.poll(() => requests.length).toBe(1);
  expect(requests[0]).toMatchObject({ id: "invoice", revision: 3, action: "continue" });
});

test("explains a saved reminder's email failure and keeps English on saved action links", async ({ page }) => {
  const conversation = {
    id: "history", title: "Payment and reminder", lastMessage: "",
    messages: [{ id: "old-failure", role: "assistant", text: "email_unavailable", createdAt: "" }],
    run: {
      id: "retry-run", revision: 3, active: true,
      pending: { kind: "retry", question: "email_unavailable" },
      completed: [{ tool: "recordPayment", id: "first-payment", href: "/projects/alpha/expenses?expenseTab=payments&expenseRecord=first-payment" }],
    },
  };
  await page.route("**/api/assistant/conversations**", (route) => route.fulfill({
    json: new URL(route.request().url()).searchParams.has("id") ? { conversation } : { conversations: [conversation] },
  }));
  await page.goto(`${url}/?lang=en`);
  await page.getByRole("button", { name: "Open project assistant" }).click();
  await page.getByRole("button", { name: "Conversation history", exact: true }).click();
  await page.getByRole("button", { name: "Payment and reminder", exact: true }).click();
  await expect(page.getByText("Your reminder was saved. Email is currently unavailable. You can retry sending the confirmation.", { exact: true })).toHaveCount(1);
  await expect(page.getByText("email_unavailable", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Retry failed action" })).toBeEnabled();
  await expect(page.getByRole("link", { name: "Payment", exact: true })).toHaveAttribute("href", "/projects/alpha/expenses?expenseTab=payments&expenseRecord=first-payment&lang=en");
});

test("keeps the answer free of inline links and folds document pages under Sources", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const file = "/api/files?id=plans&preview=pdf&project=alpha";
  const title = "Planos municipales de Casa Mirador.pdf";
  await page.route("**/api/assistant/conversations**", (route) => route.fulfill({ json: { conversations: [] } }));
  await page.route("**/api/assistant/chat", (route) => route.fulfill({
    contentType: "text/event-stream",
    body: sse("text_delta", { delta: `Encontré los planos.\n\n- **Versión municipal**\n- [Abrir página](${file}#page=2)\n- [Enlace no verificado](https://example.test/other)` }) +
      sse("citation", { id: "p2", kind: "document", label: title + " · p. 2", href: file + "#page=2" }) +
      sse("citation", { id: "p22", kind: "document", label: title + " · p. 22", href: file + "#page=22" }) +
      sse("done", { messageId: "plans-answer" }),
  }));
  await page.goto(`${url}/?visual=1`);
  await page.getByRole("button", { name: "Abrir asistente del proyecto" }).click();
  const panel = page.getByRole("dialog", { name: "Asistente del proyecto" });
  await panel.getByRole("textbox").fill("Pasame los planos para la Municipalidad");
  await panel.getByRole("button", { name: "Enviar mensaje" }).click();

  await expect(panel.getByText("Versión municipal", { exact: true })).toBeVisible();
  await expect(panel.getByText("Abrir página", { exact: true })).toBeVisible();
  await expect(panel.getByRole("link", { name: "Abrir página" })).toHaveCount(0);
  await expect(panel.getByRole("link", { name: "Enlace no verificado" })).toHaveCount(0);
  const sources = panel.getByRole("region", { name: "Fuentes" });
  await expect(sources.locator("summary")).toHaveText("Fuentes (1)");
  await expect(sources.getByRole("link")).toHaveCount(0);
  await sources.locator("summary").click();
  await expect(sources.getByText(title, { exact: true })).toHaveCount(1);
  await expect(sources.getByRole("link", { name: "Descargar " + title })).toHaveAttribute("href", "/api/files?id=plans&project=alpha");
  await expect(sources.getByRole("link", { name: title + " · p. 2", exact: true })).toHaveAttribute("href", file + "#page=2");
  await expect(sources.getByRole("link", { name: title + " · p. 22" })).toHaveAttribute("href", file + "#page=22");
  await expect(panel.getByRole("button", { name: "Adjuntar factura o comprobante" })).toBeVisible();

  for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 700 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(viewport);
    await expect(panel).toBeVisible();
    expect(await panel.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
    await expect(panel.getByRole("textbox")).toBeInViewport();
    if (viewport.width === 390) await panel.screenshot({ path: testInfo.outputPath("assistant-mobile.png") });
  }
  await page.route("**/api/files?id=plans&project=alpha", (route) => route.fulfill({
    headers: { "Content-Type": "application/pdf", "Content-Disposition": 'attachment; filename="municipal.pdf"' },
    body: "%PDF-1.4",
  }));
  const download = page.waitForEvent("download");
  await sources.getByRole("link", { name: "Descargar " + title }).click();
  expect((await download).suggestedFilename()).toBe("municipal.pdf");
});

test("invoice choices stay local until a specific request and never follow a new file", async ({ page }) => {
  const sent: string[] = [];
  await page.route("**/api/assistant/conversations**", route => route.fulfill({ json: { conversations: [] } }));
  await page.route("**/api/assistant/documents**", route => route.fulfill({ json: { status: "ready" } }));
  await page.route("**/api/assistant/chat", route => {
    sent.push(route.request().postDataBuffer()!.toString());
    return route.fulfill({ contentType: "text/event-stream", body: sse("text_delta", { delta: "Resumen solicitado" }) + sse("done", {}) });
  });
  await page.goto(url + "/?visual=1");
  await page.getByRole("button", { name: "Abrir asistente del proyecto" }).click();
  const attach = (name: string) => page.locator('input[type="file"]').setInputFiles({ name, mimeType: "application/pdf", buffer: Buffer.from("demo") });
  await attach("primera.pdf");
  await page.getByRole("button", { name: "Guardala" }).click();
  await page.getByRole("button", { name: "No, volver" }).click();
  await expect(page.getByText("primera.pdf")).toBeVisible();
  await expect(page.getByText("¿Qué querés que haga con esta factura?")).toBeVisible();
  await page.getByRole("textbox").fill("Guárdala, por favor.");
  await page.getByRole("textbox").press("Enter");
  await expect(page.getByText(/¿Querés que actualice el Excel/)).toBeVisible();
  await page.getByRole("button", { name: "Quitar" }).click();
  await attach("segunda.pdf");
  await expect(page.getByText(/¿Querés que actualice el Excel/)).toHaveCount(0);
  await page.getByRole("textbox").fill("sí");
  await page.getByRole("textbox").press("Enter");
  await expect(page.getByRole("alert")).toContainText("Elegí");
  expect(sent).toEqual([]);
  await page.getByRole("button", { name: "Resumila" }).click();
  await expect(page.getByText("Resumen solicitado")).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toContain("segunda.pdf");
  expect(sent[0]).toContain("Resumí esta factura sin guardarla");
  expect(sent[0]).not.toMatch(/primera.pdf|Excel|Drive/);
});

test("a failed invoice preview keeps the file and waits for another explicit choice", async ({ page }) => {
  let attempts = 0;
  await page.route("**/api/assistant/conversations**", route => route.fulfill({ json: { conversations: [] } }));
  await page.route("**/api/assistant/documents**", route => route.fulfill({ json: { status: "ready" } }));
  await page.route("**/api/assistant/chat", route => {
    attempts++;
    return route.fulfill({ status: 503, body: "" });
  });
  await page.goto(url + "/?visual=1");
  await page.getByRole("button", { name: "Abrir asistente del proyecto" }).click();
  await page.locator('input[type="file"]').setInputFiles({ name: "pendiente.pdf", mimeType: "application/pdf", buffer: Buffer.from("demo") });
  await page.getByRole("button", { name: "Guardala" }).click();
  await page.getByRole("button", { name: "Sí, ver cambios" }).click();
  await expect(page.getByRole("alert")).toContainText("no pudo completar");
  await expect(page.getByText("pendiente.pdf")).toBeVisible();
  await expect(page.getByText(/¿Querés que actualice el Excel/)).toBeVisible();
  await expect(page.getByText(/Revisá esta factura para actualizar/)).toHaveCount(0);
  await page.getByRole("textbox").fill("no");
  await page.getByRole("textbox").press("Enter");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Guardala" })).toBeVisible();
  await page.getByRole("button", { name: "Nueva conversación" }).click();
  await expect(page.getByText("pendiente.pdf")).toHaveCount(0);
  expect(attempts).toBe(1);
});

test("an editor can ask about an invoice but cannot start the combined save", async ({ page }) => {
  await page.route("**/api/assistant/conversations**", route => route.fulfill({ json: { conversations: [] } }));
  await page.route("**/api/assistant/documents**", route => route.fulfill({ json: { status: "ready" } }));
  await page.goto(url + "/?visual=1&editor=1");
  await page.getByRole("button", { name: "Abrir asistente del proyecto" }).click();
  await page.locator('input[type="file"]').setInputFiles({ name: "editor.png", mimeType: "image/png", buffer: Buffer.from("test") });
  await expect(page.getByRole("button", { name: "Guardala" })).toHaveCount(0);
  await page.getByRole("textbox").fill("guardala");
  await page.getByRole("textbox").press("Enter");
  await expect(page.getByRole("alert")).toContainText("administrador del proyecto");
  await expect(page.getByRole("button", { name: "Sí, ver cambios" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Resumila" })).toBeVisible();
});

test("a chat correction replaces an invoice choice with a new detail preview on the same upload", async ({ page }) => {
  const answer = "No es el tubo, son clavos. Creá una línea de materiales de construcción varios. Total 37404, ya pagué.";
  const pending = { id: "invoice", revision: 4, invoiceAttachment: true, active: true, completed: [],
    pending: { kind: "input", question: "¿Qué línea?", options: [{ id: "tube", label: "Tubo rectangular" }] } };
  const review = { ...pending, revision: 6, receiptConfirmation: "corrected:6", pending: { kind: "review", question: "Revisá los datos", action: {
    tool: "saveDriveInvoice", fields: { vendor: "Ferretería de prueba", reference: "F-15", documentDate: "2026-02-21", amount: 37404, currency: "CRC" },
    labels: { uploadId: "ferreteria.pdf" },
    invoice: { changes: [{ budgetLineId: "a", label: "Consumibles", tab: "Presupuesto", address: "G12", amount: 37404, before: 0, after: 37404,
      details: ["↳ Factura · F-15 · Materiales de construcción varios · Clavos · CRC 37404.00"] }] },
  } } };
  const requests: object[] = [];
  let uploads = 0;
  await page.setViewportSize({ width: 320, height: 690 });
  await page.route("**/api/assistant/conversations**", route => route.fulfill({ json: { conversations: [] } }));
  await page.route("**/api/assistant/documents**", route => route.fulfill({ json: { status: "ready" } }));
  await page.route("**/api/assistant/chat", route => {
    uploads++;
    return route.fulfill({ contentType: "text/event-stream", body: sse("conversation", { id: "thread" }) +
      sse("text_delta", { delta: pending.pending.question }) + sse("run", { run: pending }) + sse("done", {}) });
  });
  await page.route("**/api/assistant/runs", route => {
    requests.push(route.request().postDataJSON());
    return requests.length === 1 ? route.fulfill({ status: 503 }) : route.fulfill({ json: { conversation: { messages: [], run: review } } });
  });
  await page.goto(url + "/?visual=1");
  await page.getByRole("button", { name: "Abrir asistente del proyecto" }).click();
  await page.locator('input[type="file"]').setInputFiles({ name: "ferreteria.pdf", mimeType: "application/pdf", buffer: Buffer.from("demo") });
  const chat = page.getByRole("textbox", { name: "Pregunta para el asistente del proyecto" });
  await chat.fill("Registrá esta factura");
  await chat.press("Enter");
  await expect(page.getByRole("button", { name: "Tubo rectangular" })).toBeVisible();
  await expect(page.getByText("¿Qué línea?", { exact: true })).toHaveCount(1);
  await chat.fill(answer);
  await chat.press("Enter");
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(chat).toHaveValue(answer);
  await chat.press("Enter");
  await expect(page.getByText("Nueva línea", { exact: true })).toBeVisible();
  await expect(page.getByText(/Materiales de construcción varios · Clavos/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Tubo rectangular" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Crear comprobante y actualizar Drive" })).toBeDisabled();
  await expect(chat).toHaveValue("");
  await chat.fill("Sí");
  await chat.press("Enter");
  await expect(page.getByRole("alert")).toContainText("Usá la tarjeta");
  expect(uploads).toBe(1);
  expect(requests).toHaveLength(2);
  for (const request of requests) expect(request).toMatchObject({ action: "reviseInvoice", revision: 4, id: "invoice", conversationId: "thread", projectId: "alpha", answer });
});

for (const scenario of ["stop waiting", "lost reply", "stalled planner"] as const) {
  test("invoice correction does not lock the chat or resend writes: " + scenario, async ({ page }, testInfo) => {
    const answer = "Consolidá las líneas en una sola llamada Gastos Varios";
    const preview = (revision: number, details: string[]) => ({
      id: "invoice", active: true, revision, invoiceAttachment: true, receiptConfirmation: "invoice:" + revision, completed: [],
      pending: { kind: "review", question: "", action: {
        tool: "saveDriveInvoice", fields: { vendor: "Ferretería de prueba", reference: "F-8", documentDate: "2026-02-21", amount: 105.25, currency: "CRC" },
        labels: { uploadId: "ferreteria.pdf" },
        invoice: { changes: [{ budgetLineId: "a", label: "Consumibles", tab: "Plan", address: "C3", amount: 105.25, before: 0, after: 105.25,
          details: details.map(line => "↳ Factura · F-8 · " + line) }] },
      } },
    });
    const original = preview(4, ["Clavos · CRC 35.25", "Madera · CRC 70.00"]);
    const result = preview(5, ["Gastos Varios · CRC 105.25"]);
    const planning = { id: "invoice", active: true, revision: 5, invoicePlanning: true, pending: null, completed: [] };
    const requests: unknown[] = [];
    let checks = 0;
    await page.setViewportSize({ width: 320, height: 690 });
    await page.clock.install();
    await page.route("**/api/assistant/documents**", route => route.fulfill({ json: { status: "ready" } }));
    await page.route("**/api/assistant/conversations**", route => {
      if (!new URL(route.request().url()).searchParams.has("id")) return route.fulfill({ json: { conversations: [] } });
      checks++;
      return route.fulfill({ json: { conversation: { id: "thread", messages: [{ role: "user", text: answer, id: "answer" }],
        run: scenario === "stop waiting" ? original : scenario === "lost reply" ? result : planning } } });
    });
    await page.route("**/api/assistant/chat", route => route.fulfill({ contentType: "text/event-stream", body:
      sse("conversation", { id: "thread" }) + sse("text_delta", { delta: "Revisá los datos antes de guardar." }) + sse("run", { run: original }) + sse("done", {}) }));
    await page.route("**/api/assistant/runs", route => { requests.push(route.request().postDataJSON()); });
    await page.goto(url + "/?visual=1");
    await page.getByRole("button", { name: "Abrir asistente del proyecto" }).click();
    await page.locator('input[type="file"]').setInputFiles({ name: "ferreteria.pdf", mimeType: "application/pdf", buffer: Buffer.from("demo") });
    const chat = page.getByRole("textbox", { name: "Pregunta para el asistente del proyecto" });
    await chat.fill("Registrá esta factura");
    await chat.press("Enter");
    await expect(page.locator(".invoice-line")).toHaveCount(2);
    await chat.fill(answer);
    await chat.press("Enter");
    await expect(page.getByText("Actualizando la propuesta…")).toBeVisible();
    await expect(chat).toBeEditable();
    await expect(chat).toHaveValue("");
    await expect(page.getByText(answer, { exact: true })).toBeVisible();
    await expect.poll(() => requests.length).toBe(1);
    if (scenario === "stop waiting") {
      await chat.fill("Preservá este texto");
      await page.getByRole("button", { name: "Dejar de esperar" }).click();
      await expect(page.getByRole("alert")).toContainText("Conservé tu texto");
      await expect(chat).toHaveValue("Preservá este texto");
      await expect(page.getByRole("button", { name: "Enviar mensaje" })).toBeEnabled();
    } else {
      await page.clock.fastForward(31000);
      await expect.poll(() => checks).toBe(1);
      if (scenario === "lost reply") {
        await expect(page.locator(".invoice-line")).toHaveCount(1);
        await expect(page.locator(".invoice-line")).toContainText("Gastos Varios");
        await expect(page.locator(".invoice-line")).toContainText("105,25");
        await expect(page.getByText("Consumibles")).toBeVisible();
        await expect(chat).toHaveValue("");
        await expect(page.getByRole("button", { name: "Crear comprobante y actualizar Drive" })).toBeDisabled();
        for (const size of [{ width: 320, height: 690 }, { width: 844, height: 390 }, { width: 390, height: 850 }]) {
          await page.setViewportSize(size);
          expect(await page.locator(".assistant-messages").evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
        }
        await page.locator(".invoice-card").screenshot({ path: testInfo.outputPath("invoice-grouped.png"), animations: "disabled" });
      } else {
        await expect(page.getByRole("button", { name: "Cancelar acciones pendientes" })).toBeEnabled();
        for (let i = 1; i <= 12; i++) {
          await page.clock.fastForward(4000);
          await expect.poll(() => checks).toBe(i + 1);
        }
        await expect(page.getByRole("alert")).toContainText("Dejé de consultar");
        await page.clock.fastForward(60000);
        expect(checks).toBe(13);
      }
    }
    await expect(page.getByText("Actualizando la propuesta…")).toHaveCount(0);
    await expect(chat).toBeEditable();
    expect(requests).toEqual([expect.objectContaining({ action: "reviseInvoice", answer, revision: 4 })]);
  });
}

test("keeps an earlier invoice identifiable in history and shows an existing receipt without opening or approving it", async ({ page }) => {
  const filename = "factura-sintetica-0000000000000000000000000000000000000001234.pdf";
  const prompt = "Revisá esta factura para actualizar Gasto en el Excel de Drive y crear un comprobante con el archivo adjunto. No registres un pago.";
  const conversation = { id: "old", title: filename, lastMessage: "", updatedAt: "2026-12-22T19:49:00Z", messages: [
    { id: "u", role: "user", text: prompt + " [" + filename + "]" },
    { id: "a", role: "assistant", text: "La factura ya está registrada. Revisá Comprobantes y Drive antes de continuar." },
  ] };
  const actions: unknown[] = [];
  await page.setViewportSize({ width: 320, height: 690 });
  await page.route("**/api/assistant/conversations**", route => route.fulfill({ json: new URL(route.request().url()).searchParams.has("id")
    ? { conversation } : { conversations: [conversation] } }));
  await page.route("**/api/assistant/runs", route => { actions.push(route.request().postDataJSON()); return route.abort(); });
  await page.route("**/api/assistant/chat", route => route.fulfill({ contentType: "text/event-stream", body:
    sse("conversation", { id: "new" }) + sse("text_delta", { delta: "Ya existe un comprobante con este archivo. Esta revisión no guardó nada.\n\n#F-1234 · Ferretería de prueba" }) +
    sse("view", { href: "/projects/alpha/expenses?expenseTab=documents&expenseRecord=earlier", label: "documents", existingReceipt: true }) +
    sse("done", { messageId: "match" }) }));
  await page.goto(url + "/?visual=1");
  await page.getByRole("button", { name: "Abrir asistente del proyecto" }).click();
  await page.getByRole("button", { name: "Historial", exact: true }).click();
  await page.getByRole("button", { name: /^factura-sintetica/ }).click();
  await expect(page.locator(".assistant-invoice-file")).toHaveText(filename);
  await expect(page.getByText(/posible coincidencia anterior/)).toBeVisible();
  await expect(page.getByText(/ya está registrada/)).toHaveCount(0);
  await page.getByRole("button", { name: "Nueva conversación" }).click();
  await page.locator('input[type="file"]').setInputFiles({ name: filename, mimeType: "application/pdf", buffer: Buffer.from("test") });
  await page.getByRole("button", { name: "Guardala" }).click();
  await page.getByRole("button", { name: "Sí, ver cambios" }).click();
  await expect(page.getByRole("link", { name: "Ver comprobante existente" })).toHaveAttribute("href", /expenseRecord=earlier/);
  await expect(page.locator(".assistant-invoice-file")).toHaveText(filename);
  await expect(page.getByText(/#F-1234/)).toBeVisible();
  expect(await page.locator(".assistant-messages").evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  expect(actions).toEqual([]);
  expect(page.url()).not.toContain("/expenses");
});

test("paid invoice shows editable grouping, one explicit approval, refreshed budget and a linked receipt", async ({ page }, testInfo) => {
  const fields = { vendor: "Ferretería de prueba", reference: "A-1234", documentDate: "2025-04-15", currency: "CRC", amount: 105.25 };
  const label = "Construcción · Formaleta / madera / consumibles";
  const review = (revision: number, details: string[]) => ({
    id: "r", revision, active: true, invoiceAttachment: true, receiptConfirmation: "invoice:" + revision, completed: [],
    pending: { kind: "review", question: "", action: { tool: "saveDriveInvoice", fields, labels: { uploadId: "prueba.pdf" },
      invoice: { paymentDate: fields.documentDate, changes: [{ label, budgetLineId: "a", amount: 105.25, before: 0, after: 105.25,
        tab: "Presupuesto", address: "G17", details: details.map(detail => "↳ Factura · A-1234 · " + detail) }] } } },
  });
  const original = review(4, ["Clavos galvanizados · CRC 55.00", "Madera · CRC 50.25"]);
  const grouped = review(5, ["Gastos Varios · CRC 105.25"]);
  const completed = { id: "r", revision: 8, active: false, pending: null, completed: [{ tool: "saveDriveInvoice", id: "doc",
    href: "/?project=alpha&section=expenses&expenseTab=documents&expenseRecord=doc",
    invoicePayment: { ...fields, paymentDate: "2025-04-16", parts: [{ label, line: "Gastos Varios", amount: 105.25 }] } }] };
  const requests: unknown[] = [];
  await page.setViewportSize({ width: 390, height: 790 });
  await page.route("**/api/assistant/documents**", route => route.fulfill({ json: { status: "ready" } }));
  await page.route("**/api/assistant/conversations**", route => route.fulfill({ json: { conversations: [] } }));
  await page.route("**/api/assistant/chat", route => {
    expect(route.request().postData()).not.toContain("No registres un pago");
    return route.fulfill({ contentType: "text/event-stream", body: sse("conversation", { id: "thread" }) + sse("run", { run: original }) + sse("done", {}) });
  });
  await page.route("**/api/assistant/runs", route => {
    requests.push(route.request().postDataJSON());
    if (requests.length === 1) return route.fulfill({ status: 503 });
    return route.fulfill({ json: { conversation: { id: "thread", messages: [], run: requests.length === 2 ? grouped : completed } } });
  });
  await page.goto(url + "/?visual=1");
  await page.evaluate(() => window.addEventListener("houseplanner-budget-updated", () => {
    document.body.dataset.updated = String(Number(document.body.dataset.updated || 0) + 1);
  }));
  await page.getByRole("button", { name: "Abrir asistente del proyecto" }).click();
  await page.locator('input[type="file"]').setInputFiles({ name: "prueba.pdf", mimeType: "application/pdf", buffer: Buffer.from("demo") });
  await page.getByRole("button", { name: "Guardala" }).click();
  await page.getByRole("button", { name: "Sí, ver cambios" }).click();
  const group = page.getByRole("button", { name: "Agrupar en una línea" });
  const confirm = page.getByRole("button", { name: /Confirmar pago/ });
  await expect(confirm).toBeDisabled();
  for (const size of [{ width: 320, height: 640 }, { width: 844, height: 390 }, { width: 390, height: 790 }]) {
    await page.setViewportSize(size);
    await expect(group).toBeVisible();
    expect(await group.evaluate(node => node.clientHeight)).toBeGreaterThanOrEqual(44);
    expect(await page.locator(".assistant-messages").evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  }
  await page.locator(".invoice-card").screenshot({ path: testInfo.outputPath("paid-preview.png"), animations: "disabled" });
  await page.getByLabel("Fecha de pago").fill("2025-04-14");
  await group.click();
  const name = page.getByLabel("Nombre de la línea");
  await expect(name).toHaveValue("Gastos Varios");
  await expect(confirm).toHaveCount(0);
  await name.fill("Materiales varios");
  await page.getByRole("button", { name: "Actualizar propuesta" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(name).toHaveValue("Materiales varios");
  await name.fill("Gastos Varios");
  await name.press("Enter");
  await expect(page.locator(".invoice-line")).toHaveCount(1);
  await expect(page.locator(".invoice-line")).toContainText("Gastos Varios");
  await expect(confirm).toBeDisabled();
  await page.getByRole("checkbox").check();
  await expect(page.getByLabel("Fecha de pago")).toHaveValue("2025-04-14");
  await page.getByLabel("Fecha de pago").fill("2025-04-16");
  await expect(confirm).toBeDisabled();
  await page.getByRole("checkbox").check();
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(page.locator(".invoice-success")).toContainText("Pago registrado");
  await expect(page.getByRole("button", { name: "Sí, ver cambios" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Quitar" })).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.locator(".invoice-success")).toContainText("Gastos Varios");
  await expect(page.locator(".invoice-success")).toContainText("105,25");
  await expect(page.getByRole("link", { name: "Ver comprobante" })).toHaveAttribute("href", /expenseRecord=doc/);
  await expect(page.locator("body")).toHaveAttribute("data-updated", "1");
  await page.locator(".assistant-panel").screenshot({ path: testInfo.outputPath("paid-result.png"), animations: "disabled" });
  expect(requests).toEqual([expect.objectContaining({ action: "reviseInvoice", lineName: "Materiales varios" }),
    expect.objectContaining({ action: "reviseInvoice", lineName: "Gastos Varios" }),
    expect.objectContaining({ action: "approve", revision: 5, receiptConfirmation: "invoice:5", confirmedPaid: true, paymentDate: "2025-04-16" })]);
});

test("reviews an invoice for Drive before saving on mobile", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 690 });
  const requests: unknown[] = [];
  const action = {
    tool: "saveDriveInvoice", fields: { vendor: "Ferretería de prueba", reference: "F-1821", documentDate: "2026-02-01", amount: 37404, currency: "CRC" },
    labels: { uploadId: "factura-sintetica-con-nombre-muy-largo.pdf" },
    invoice: { replaces: { id: "deleted", operationId: "old" }, changes: [{ budgetLineId: "a", label: "Obra gris · Formaleta, madera y consumibles", tab: "Presupuesto", address: "G12", amount: 37404, before: 25000, after: 62404, details: ["↳ Factura · F-1821 · Varios · Clavos de acero · CRC 37404.00"] }] },
  };
  const question = "Revisá los datos antes de guardar.";
  const run = { id: "invoice", active: true, invoiceAttachment: true, revision: 1, receiptConfirmation: "receipt:1", completed: [], pending: { kind: "review", question, action } };
  const citations = Array.from({ length: 7 }, (_, i) => ({ kind: "budget", id: "budget:" + i, label: "Resultado " + i, budgetLineId: String(i) }));
  await page.route("**/api/assistant/conversations**", route => route.fulfill({ json: { conversations: [] } }));
  await page.route("**/api/assistant/documents**", route => route.fulfill({ json: { status: "ready" } }));
  const chats: string[] = [];
  await page.route("**/api/assistant/chat", route => {
    chats.push(route.request().postDataBuffer()!.toString());
    return route.fulfill({ contentType: "text/event-stream", body:
      sse("conversation", { id: "thread" }) + sse("text_delta", { delta: question }) + citations.map(c => sse("citation", c)).join("") + sse("run", { run }) + sse("done", { messageId: "review" }) });
  });
  await page.route("**/api/assistant/runs", route => {
    requests.push(route.request().postDataJSON());
    if (requests.length === 2) return route.fulfill({ json: { conversation: { messages: [], run: {
      id: "invoice", active: false, revision: 3, pending: null,
      completed: [{ tool: "saveDriveInvoice", id: "receipt", href: "/projects/alpha/expenses?expenseTab=documents&expenseRecord=receipt" }],
    } } } });
    return route.fulfill({ json: { conversation: { messages: [
      { id: "prompt", role: "user", text: "Revisá esta factura para actualizar Gasto en el Excel de Drive y crear un comprobante con el archivo adjunto. No registres un pago. [" + action.labels.uploadId + "]" },
      { id: "review", role: "assistant", text: question, citations },
      { id: "approval", role: "assistant", invoiceApproval: true, createdAt: "2026-02-01T19:00:05Z", text: "Aprobación recibida para actualizar Drive y crear el comprobante." },
    ], run: { ...run, invoiceAttachment: false, revision: 2, receiptConfirmation: "receipt:2", pending: { kind: "retry", question: "invoice_receipt_saved_sheet_unverified",
      savedInvoice: { vendor: action.fields.vendor, reference: action.fields.reference, documentDate: action.fields.documentDate, currency: "CRC", amount: action.fields.amount, parents: [action.invoice.changes[0].label] } } } } } });
  });
  await page.goto(url + "/?visual=1");
  await page.getByRole("button", { name: "Abrir asistente del proyecto" }).click();
  await page.locator('input[type="file"]').setInputFiles({ name: action.labels.uploadId, mimeType: "application/pdf", buffer: Buffer.from("test") });
  await expect(page.getByText("¿Qué querés que haga con esta factura?")).toBeVisible();
  await page.getByRole("textbox").fill("guardala");
  await page.getByRole("textbox").press("Enter");
  await expect(page.getByText("¿Querés que actualice el Excel de Drive, registre el pago y vincule el comprobante?")).toBeVisible();
  for (const size of [{ width: 320, height: 690 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(size);
    const choice = page.getByRole("button", { name: "Sí, ver cambios" });
    await expect(choice).toBeVisible();
    expect(await choice.evaluate(node => node.clientHeight)).toBeGreaterThanOrEqual(42);
    expect(await page.locator(".assistant-messages").evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  }
  expect(chats).toEqual([]);
  expect(requests).toEqual([]);
  await page.getByRole("textbox").fill("Sí, por favor");
  await page.getByRole("textbox").press("Enter");
  await expect(page.getByText("Ferretería de prueba", { exact: true })).toBeVisible();
  await expect(page.getByText("Varios · Clavos de acero")).toBeVisible();
  await expect(page.getByText(/El comprobante anterior se eliminó/)).toBeVisible();
  await expect(page.getByText(question)).toHaveCount(0);
  await expect(page.locator(".assistant-sources")).toHaveCount(0);
  await expect(page.getByText(/Presupuesto!G12/)).toBeHidden();
  await page.getByText("Ver detalles", { exact: true }).click();
  await expect(page.getByText(/Presupuesto!G12/)).toBeVisible();
  await expect(page.locator(".invoice-card details")).toContainText(action.labels.uploadId);
  await page.getByText("Ver detalles", { exact: true }).click();
  expect(chats).toHaveLength(1);
  expect(chats[0]).toContain(action.labels.uploadId);
  expect(chats[0]).toContain("actualizar Gasto en el Excel de Drive y crear un comprobante");
  await expect(page.locator(".invoice-balance")).toContainText(/25.000,00 → .*62.404,00/);
  await expect(page.locator(".invoice-card header")).toContainText("#F-1821");
  await expect(page.locator(".assistant-approval-time")).toHaveCount(0);
  const confirm = page.getByRole("button", { name: "Crear comprobante y actualizar Drive" });
  const paid = page.getByRole("checkbox", { name: /Confirmo que la factura está pagada por completo/ });
  await expect(confirm).toBeDisabled();
  await expect(paid).not.toBeChecked();
  await paid.check();
  await expect(confirm).toBeEnabled();
  await paid.uncheck();
  await expect(confirm).toBeDisabled();
  for (const size of [{ width: 320, height: 690 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(size);
    expect(await page.locator(".assistant-invoice").evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    expect(await page.locator(".assistant-messages").evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    expect(await confirm.evaluate(node => node.clientHeight)).toBeGreaterThanOrEqual(44);
  }
  await page.setViewportSize({ width: 390, height: 720 });
  await expect(page.getByRole("button", { name: "Editar nombre de línea" })).toBeVisible();
  await page.locator(".invoice-card").screenshot({ path: testInfo.outputPath("invoice-review.png"), animations: "disabled" });
  await paid.check();
  expect(requests).toEqual([]);
  await confirm.click();
  await expect(page.getByText(/Comprobante guardado/)).toBeVisible();
  await expect(page.getByText("Gasto en Drive sin confirmar")).toBeVisible();
  await expect(page.getByText(question)).toHaveCount(0);
  await expect(page.locator(".assistant-sources")).toHaveCount(0);
  await expect(page.getByText(/No registres un pago/)).toHaveCount(0);
  await expect(page.locator(".assistant-invoice-file")).toHaveText(action.labels.uploadId);
  await expect(page.locator(".assistant-approval-time")).toHaveAttribute("datetime", "2026-02-01T19:00:05Z");
  await expect(page.locator(".invoice-card header")).toContainText("#F-1821");
  await page.locator(".invoice-card").screenshot({ path: testInfo.outputPath("invoice-pending.png"), animations: "disabled" });
  expect(requests).toEqual([expect.objectContaining({ action: "approve", receiptConfirmation: "receipt:1", confirmedPaid: true, revision: 1, projectId: "alpha" })]);
  const retry = page.getByRole("button", { name: "Verificar y completar en Drive" });
  await expect(retry).toBeDisabled();
  await page.getByRole("checkbox", { name: /Autorizo sumar el gasto/ }).check();
  expect(requests).toHaveLength(1);
  await retry.click();
  await expect(page.getByRole("link", { name: "Gasto en Drive y comprobante" })).toHaveAttribute("href", /expenseRecord=receipt/);
  expect(requests[1]).toMatchObject({ action: "retry", confirmedPaid: true, receiptConfirmation: "receipt:2", revision: 2, id: "invoice" });
  await expect(confirm).toHaveCount(0);
});
