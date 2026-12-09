/**
 * Copy as image draws the equation in MathLive's own maths faces. An SVG
 * drawn as an image cannot load fonts from outside itself, so a face left
 * out of it falls back to a system serif without any error: these specs
 * measure the glyphs in the PNG against the same glyph drawn straight from
 * the face.
 */

/** The ink box of `latex` as drawn by Copy as image, and of `char` drawn straight from `face`. */
async function inkBoxes(page, latex, char, face) {
  return page.evaluate(
    async ({ latex, char, face }) => {
      const inkBox = (context, width, height) => {
        const { data } = context.getImageData(0, 0, width, height);
        let top = height,
          left = width,
          bottom = -1,
          right = -1,
          ink = 0;
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            if (
              data[(y * width + x) * 4] < 128 &&
              data[(y * width + x) * 4 + 3] > 128
            ) {
              ink++;
              top = Math.min(top, y);
              bottom = Math.max(bottom, y);
              left = Math.min(left, x);
              right = Math.max(right, x);
            }
          }
        }
        return { width: right - left + 1, height: bottom - top + 1, ink };
      };

      const image = await window.__renderEquationImage(latex);
      const bitmap = await createImageBitmap(image.png);
      const drawn = document.createElement("canvas");
      drawn.width = bitmap.width;
      drawn.height = bitmap.height;
      const drawnContext = drawn.getContext("2d", { willReadFrequently: true });
      drawnContext.drawImage(bitmap, 0, 0);
      // A white ground, as pasted on a dark page the maths must still show.
      const corner = drawnContext.getImageData(0, 0, 1, 1).data;

      // The reference face is loaded here under a name of its own, so a
      // missing file fails the load instead of falling back to a serif.
      const referenceFace = new FontFace(
        "Reference",
        `url(fonts/${face.file}.woff2)`,
        { style: face.style },
      );
      document.fonts.add(await referenceFace.load());
      const font = `${face.style} 48px Reference`;
      const reference = document.createElement("canvas");
      reference.width = 200;
      reference.height = 200;
      const referenceContext = reference.getContext("2d", {
        willReadFrequently: true,
      });
      referenceContext.fillStyle = "#fff";
      referenceContext.fillRect(0, 0, 200, 200);
      referenceContext.fillStyle = "#000";
      referenceContext.font = font;
      referenceContext.fillText(char, 50, 150);

      return {
        size: {
          width: image.width,
          height: image.height,
          pixels: [bitmap.width, bitmap.height],
        },
        corner: [...corner],
        drawn: inkBox(drawnContext, bitmap.width, bitmap.height),
        reference: inkBox(referenceContext, 200, 200),
      };
    },
    { latex, char, face },
  );
}

const MATH_ITALIC = { file: "KaTeX_Math-Italic", style: "italic" };
const AMS = { file: "KaTeX_AMS-Regular", style: "normal" };

/**
 * Same glyph: the ink box within 2px each way and the amount of ink within
 * a tenth. The box alone is not enough: a system serif R can land within
 * 2px of the hollow blackboard R while carrying far more ink.
 */
function sameGlyph({ drawn, reference }) {
  return (
    Math.abs(drawn.width - reference.width) <= 2 &&
    Math.abs(drawn.height - reference.height) <= 2 &&
    Math.abs(drawn.ink - reference.ink) <= reference.ink / 10
  );
}

function assertSameGlyph(result, label) {
  const { drawn, reference } = result;
  if (!sameGlyph(result)) {
    throw new Error(
      `${label}: ink ${drawn.width}×${drawn.height} (${drawn.ink} px) in the PNG, ` +
        `${reference.width}×${reference.height} (${reference.ink} px) in the face`,
    );
  }
}

/** The PNG is twice the image's CSS size, on an opaque white ground. */
export async function imageIsTwiceItsSizeOnWhite(page) {
  const result = await inkBoxes(page, "x", "x", MATH_ITALIC);
  const { width, height, pixels } = result.size;
  if (pixels[0] !== width * 2 || pixels[1] !== height * 2) {
    throw new Error(
      `PNG is ${pixels.join("×")} for a ${width}×${height} image`,
    );
  }
  if (result.corner.join() !== "255,255,255,255")
    throw new Error(`ground is rgba(${result.corner.join()})`);
}

/** An italic x comes out in KaTeX Math Italic, at twice the 24px maths size. */
export async function mathsLettersUseTheKatexMathFace(page) {
  assertSameGlyph(await inkBoxes(page, "x", "x", MATH_ITALIC), "x");
}

/** A blackboard R comes out in the KaTeX AMS face. */
export async function blackboardLettersUseTheKatexAmsFace(page) {
  assertSameGlyph(await inkBoxes(page, "\\mathbb{R}", "R", AMS), "\\mathbb{R}");
}

/**
 * The checks above can fail: the serif a face-less image falls back to
 * draws a glyph they tell apart from the face. Drawing the image without
 * its faces does not show this everywhere, since some Chrome builds let
 * an SVG image use faces the page has already loaded.
 */
export async function aFallbackSerifFailsTheGlyphCheck(page) {
  const boxes = await page.evaluate(async (face) => {
    const inkBox = (font, char) => {
      const canvas = document.createElement("canvas");
      canvas.width = 200;
      canvas.height = 200;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.fillStyle = "#fff";
      context.fillRect(0, 0, 200, 200);
      context.fillStyle = "#000";
      context.font = font;
      context.fillText(char, 50, 150);
      const { data } = context.getImageData(0, 0, 200, 200);
      let top = 200,
        left = 200,
        bottom = -1,
        right = -1,
        ink = 0;
      for (let y = 0; y < 200; y++) {
        for (let x = 0; x < 200; x++) {
          if (data[(y * 200 + x) * 4] < 128) {
            ink++;
            top = Math.min(top, y);
            bottom = Math.max(bottom, y);
            left = Math.min(left, x);
            right = Math.max(right, x);
          }
        }
      }
      return { width: right - left + 1, height: bottom - top + 1, ink };
    };
    const referenceFace = new FontFace(
      "Reference",
      `url(fonts/${face.file}.woff2)`,
      { style: face.style },
    );
    document.fonts.add(await referenceFace.load());
    return {
      drawn: inkBox("48px serif", "R"),
      reference: inkBox(`${face.style} 48px Reference`, "R"),
    };
  }, AMS);
  if (boxes.drawn.ink === 0)
    throw new Error("nothing drawn in the fallback serif");
  if (sameGlyph(boxes)) {
    throw new Error(
      `a serif R passed as the blackboard R: ${boxes.drawn.width}×${boxes.drawn.height} (${boxes.drawn.ink} px)`,
    );
  }
}
