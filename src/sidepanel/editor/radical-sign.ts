/**
 * The radical sign round the equation field, drawn as one SVG path: the
 * tick, the rising stroke and the bar along the frame's top edge are a
 * single line, so each meets the next at a true join and nothing is left
 * to line up between separate pieces. The frame's top right corner, where
 * the bar thins into the frame's own edge, is drawn by `.radical::after`
 * (styles.css), which the end of the path runs under.
 *
 * The tick keeps its size and the rising stroke stretches as the frame grows
 * with a tall equation, so the path is redrawn whenever the frame's size
 * changes. Its geometry is read from the frame's own styles: the stroke
 * weight (`--sign-weight`), the corner radius (`--radius-field`) and the
 * gutter the sign stands in (the frame's left margin), so the tick's left
 * edge is always the panel's content edge.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Round to a quarter pixel: crisp at 1× to 4× without a long path string. */
const q = (value: number): number => Math.round(value * 4) / 4;

/** Create the sign for `frame` and keep it drawn to the frame's size. */
export function drawRadicalSign(frame: HTMLElement): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'radical__sign');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const path = document.createElementNS(SVG_NS, 'path');
  svg.appendChild(path);

  const draw = (): void => {
    const style = getComputedStyle(frame);
    const weight = parseFloat(style.getPropertyValue('--sign-weight')) || 3;
    const radius = parseFloat(style.getPropertyValue('--radius-field')) || 14;
    const gutter = parseFloat(style.marginLeft) || 0;
    const { width, height } = frame.getBoundingClientRect();
    if (width === 0 || height === 0) return;
    const half = weight / 2;
    // Coordinates are the frame's own: x = 0 is its left edge, y = 0 its
    // top. The tick's proportions are the approved sign's at this weight;
    // its ink starts exactly at the gutter's left edge and ends on the
    // frame's bottom line.
    const left = -gutter;
    const points: Array<[number, number]> = [
      [left + half, height - 16.5],
      [left + 4.25, height - 18.25],
      [left + 9.25, height - half],
      // The apex: the rising stroke meets the bar on the frame's top left
      // corner, its centre half a stroke outside the frame on both axes.
      [-half, -half],
      // The bar runs on under the right corner piece.
      [width - radius - 2, -half],
    ];
    path.setAttribute(
      'd',
      points.map(([x, y], index) => `${index === 0 ? 'M' : 'L'}${q(x)} ${q(y)}`).join(' '),
    );
    path.setAttribute('stroke-width', String(weight));
  };

  new ResizeObserver(draw).observe(frame);
  return svg;
}
