/**
 * Copy as image: the equation as a PNG on the clipboard, drawn in the panel
 * with no network.
 *
 * MathLive's static markup is laid out inside an SVG `<foreignObject>`,
 * drawn to a canvas at twice its size and saved as a PNG. An SVG drawn as
 * an image may not load anything from outside itself, so every KaTeX face
 * the equation uses travels inside it as a data URL; without them the
 * maths would come out in a fallback serif with misplaced fractions.
 *
 * The maths is black on white, whatever the panel theme: a pasted image
 * lands in documents, slides and chats in either theme, and black on a
 * transparent ground would vanish on a dark one.
 *
 * Rich paste targets (word processors, mail, slides) also get a `text/html`
 * `<img>` with the spoken description as its alt text.
 */
import { convertLatexToMarkup } from "mathlive";
import type { EditorController } from "./editor";
import { report } from "./a11y";
import { assetUrl } from "./runtime";
import { spokenText } from "./speech";
import { staticMathCss } from "./static-maths";

/** Size of the maths in CSS pixels; the PNG holds twice as many. */
const FONT_SIZE_PX = 24;
const SCALE = 2;
const PADDING_PX = 8;
const INK = "#000000";
const GROUND = "#ffffff";

export interface EquationImage {
  readonly png: Blob;
  /** Size in CSS pixels, half the PNG's own pixel size. */
  readonly width: number;
  readonly height: number;
}

/** Data URLs of the bundled font files, read once per panel session. */
const fontData = new Map<string, Promise<string>>();

function readAsDataUrl(url: string): Promise<string> {
  let pending = fontData.get(url);
  if (!pending) {
    pending = fetch(url)
      .then((response) => {
        if (!response.ok)
          throw new Error(`Font ${url} answered ${response.status}`);
        return response.blob();
      })
      .then(
        (blob) =>
          new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = () =>
              reject(reader.error ?? new Error(`Could not read ${url}`));
            reader.readAsDataURL(blob);
          }),
      );
    // A failed read is tried again next time rather than cached.
    pending.catch(() => fontData.delete(url));
    fontData.set(url, pending);
  }
  return pending;
}

function unquote(family: string): string {
  return family.trim().replace(/^(['"])(.*)\1$/, "$2");
}

/** The bundled KaTeX faces: family, weight, style and file in `fonts/`. */
const FACES: readonly (readonly [
  string,
  number,
  "normal" | "italic",
  string,
])[] = [
  ["KaTeX_AMS", 400, "normal", "KaTeX_AMS-Regular"],
  ["KaTeX_Caligraphic", 400, "normal", "KaTeX_Caligraphic-Regular"],
  ["KaTeX_Caligraphic", 700, "normal", "KaTeX_Caligraphic-Bold"],
  ["KaTeX_Fraktur", 400, "normal", "KaTeX_Fraktur-Regular"],
  ["KaTeX_Fraktur", 700, "normal", "KaTeX_Fraktur-Bold"],
  ["KaTeX_Main", 400, "normal", "KaTeX_Main-Regular"],
  ["KaTeX_Main", 700, "normal", "KaTeX_Main-Bold"],
  ["KaTeX_Main", 400, "italic", "KaTeX_Main-Italic"],
  ["KaTeX_Main", 700, "italic", "KaTeX_Main-BoldItalic"],
  ["KaTeX_Math", 400, "italic", "KaTeX_Math-Italic"],
  ["KaTeX_Math", 700, "italic", "KaTeX_Math-BoldItalic"],
  ["KaTeX_SansSerif", 400, "normal", "KaTeX_SansSerif-Regular"],
  ["KaTeX_SansSerif", 700, "normal", "KaTeX_SansSerif-Bold"],
  ["KaTeX_SansSerif", 400, "italic", "KaTeX_SansSerif-Italic"],
  ["KaTeX_Script", 400, "normal", "KaTeX_Script-Regular"],
  ["KaTeX_Size1", 400, "normal", "KaTeX_Size1-Regular"],
  ["KaTeX_Size2", 400, "normal", "KaTeX_Size2-Regular"],
  ["KaTeX_Size3", 400, "normal", "KaTeX_Size3-Regular"],
  ["KaTeX_Size4", 400, "normal", "KaTeX_Size4-Regular"],
  ["KaTeX_Typewriter", 400, "normal", "KaTeX_Typewriter-Regular"],
];

/** Each face of the given families as an `@font-face` rule with its file inlined. */
async function inlineFontFaces(families: ReadonlySet<string>): Promise<string> {
  const faces = await Promise.all(
    FACES.filter(([family]) => families.has(family)).map(
      async ([family, weight, style, file]) => {
        const data = await readAsDataUrl(assetUrl(`fonts/${file}.woff2`));
        return `@font-face{font-family:${family};font-weight:${weight};font-style:${style};src:url("${data}") format("woff2");}`;
      },
    ),
  );
  return faces.join("");
}

/**
 * Lay the markup out in the panel, where the same fonts are loaded, to
 * learn its size and which font families it uses. The shadow root keeps
 * the panel's own styles off it, as the image will have none of them.
 */
async function measure(
  markup: string,
  css: string,
): Promise<{ width: number; height: number; families: Set<string> }> {
  const host = document.createElement("div");
  host.style.cssText =
    "position:fixed;left:-100000px;top:0;visibility:hidden;contain:layout";
  const root = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = css;
  const box = document.createElement("div");
  box.style.cssText = boxStyle();
  box.innerHTML = markup;
  root.append(style, box);
  document.body.appendChild(host);
  try {
    const families = new Set<string>();
    const loads: Promise<unknown>[] = [];
    for (const element of [box, ...box.querySelectorAll<HTMLElement>("*")]) {
      if (
        ![...element.childNodes].some(
          (n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim(),
        )
      ) {
        continue;
      }
      const computed = getComputedStyle(element);
      const family = unquote(computed.fontFamily.split(",")[0] ?? "");
      if (!family.startsWith("KaTeX_")) continue;
      families.add(family);
      loads.push(
        document.fonts.load(
          `${computed.fontStyle} ${computed.fontWeight} ${FONT_SIZE_PX}px "${family}"`,
        ),
      );
    }
    await Promise.all(loads);
    const rect = box.getBoundingClientRect();
    return {
      width: Math.ceil(rect.width),
      height: Math.ceil(rect.height),
      families,
    };
  } finally {
    host.remove();
  }
}

function boxStyle(): string {
  return [
    "display:inline-block",
    `padding:${PADDING_PX}px`,
    `font-size:${FONT_SIZE_PX}px`,
    "line-height:normal",
    `color:${INK}`,
    "white-space:nowrap",
  ].join(";");
}

/** Static markup as XHTML, which an SVG `<foreignObject>` needs. */
function toXhtml(markup: string, css: string): string {
  const box = document.createElementNS("http://www.w3.org/1999/xhtml", "div");
  box.setAttribute("style", boxStyle());
  const style = document.createElementNS(
    "http://www.w3.org/1999/xhtml",
    "style",
  );
  style.textContent = css;
  const template = document.createElement("template");
  template.innerHTML = markup;
  box.append(style, template.content);
  return new XMLSerializer().serializeToString(box);
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("The equation image did not load"));
    image.src = url;
  });
}

/** Draw `latex` as a PNG, with the maths faces it uses inlined. */
export async function renderEquationImage(
  latex: string,
): Promise<EquationImage> {
  const markup = convertLatexToMarkup(latex);
  const staticCss = staticMathCss();
  const { width, height, families } = await measure(markup, staticCss);
  const fonts = await inlineFontFaces(families);
  const css = fonts + staticCss;

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<foreignObject x="0" y="0" width="${width}" height="${height}">${toXhtml(markup, css)}</foreignObject></svg>`;
  // A data URL, not a blob URL: Chromium marks a canvas that drew a
  // foreignObject SVG from a blob URL as tainted, and a tainted canvas
  // cannot be saved as a PNG.
  const image = await loadImage(
    `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
  );
  const canvas = document.createElement("canvas");
  canvas.width = width * SCALE;
  canvas.height = height * SCALE;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("No 2D canvas");
  context.fillStyle = GROUND;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const png = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("No PNG"))),
      "image/png",
    ),
  );
  return { png, width, height };
}

function escapeAttribute(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () =>
      reject(reader.error ?? new Error("Could not read the image"));
    reader.readAsDataURL(blob);
  });
}

/** An `<img>` of the equation for rich paste targets, sized in CSS pixels. */
async function imageHtml(image: EquationImage, alt: string): Promise<string> {
  const src = await blobToDataUrl(image.png);
  return `<img src="${src}" alt="${escapeAttribute(alt)}" width="${image.width}" height="${image.height}">`;
}

/**
 * Put the equation on the clipboard as a PNG, with an HTML copy that
 * carries the spoken description as alt text. The clipboard write starts
 * at once with the image still being drawn, so the press that asked for
 * it still counts as the user's own when the image is ready.
 */
async function copyEquationImage(
  editor: EditorController,
  trigger: HTMLElement,
): Promise<void> {
  if (editor.isEmpty()) {
    report("Nothing to copy. The equation is empty.", "error");
    return;
  }
  const latex = editor.getValue("latex");
  const image = renderEquationImage(latex);
  const alt = spokenText(editor.getValue("mathml"), () =>
    editor.getSpokenText(),
  );
  const html = Promise.all([image, alt]).then(([drawn, text]) =>
    imageHtml(drawn, text),
  );
  try {
    await navigator.clipboard.write([
      new ClipboardItem({
        "image/png": image.then((drawn) => drawn.png),
        "text/html": html.then(
          (markup) => new Blob([markup], { type: "text/html" }),
        ),
      }),
    ]);
    report("Copied as an image. Paste into your document.");
  } catch (error) {
    console.error("Image copy failed:", error);
    report(
      (error as { name?: string } | null)?.name === "NotAllowedError"
        ? "Copy needs the panel to be focused – click in the panel and try again"
        : "Could not make the image – copy LaTeX or MathML instead",
      "error",
    );
  } finally {
    trigger.focus();
  }
}

/** The Copy as image button, at the end of the source view's control row. */
export function createImageCopyControl(editor: EditorController): HTMLElement {
  const row = document.createElement("div");
  row.className = "source__image";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn btn--secondary btn--slim";
  button.id = "copy-image-button";
  button.textContent = "Copy as image";
  button.addEventListener(
    "click",
    () => void copyEquationImage(editor, button),
  );
  row.appendChild(button);
  return row;
}
