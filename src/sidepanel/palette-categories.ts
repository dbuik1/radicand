/**
 * The Symbols tab's curated categories: what each key shows, says and
 * inserts. The keys are also the panel's measure of a common symbol – the
 * symbol search ranks an entry a key inserts above a rarer namesake.
 */
export interface PaletteItem {
  /** Visible glyph shown on the button. */
  glyph: string;
  /** Meaningful accessible name (announced instead of the glyph). */
  label: string;
  /** LaTeX inserted on activation; `#?` marks tab-navigable placeholders. */
  latex: string;
  /**
   * LaTeX drawn on the key in place of the glyph, for a structure no
   * character pictures (a brace over two rows); `glyph` is then only the
   * Recent list's stored fallback.
   */
  render?: string;
}

interface PaletteCategory {
  name: string;
  items: PaletteItem[];
}

export const CATEGORIES: PaletteCategory[] = [
  {
    name: 'Layout',
    // Fourteen keys: two full rows of seven at the panel's usual width.
    items: [
      { glyph: '½', label: 'Fraction', latex: '\\frac{#?}{#?}' },
      { glyph: '√', label: 'Square root', latex: '\\sqrt{#?}' },
      { glyph: 'ⁿ√', label: 'nth root', latex: '\\sqrt[#?]{#?}' },
      { glyph: 'xⁿ', label: 'Superscript (power)', latex: '#?^{#?}' },
      { glyph: 'xₙ', label: 'Subscript', latex: '#?_{#?}' },
      { glyph: '(◻)', label: 'Parentheses', latex: '\\left(#?\\right)' },
      { glyph: '[◻]', label: 'Square brackets', latex: '\\left[#?\\right]' },
      { glyph: '{◻}', label: 'Curly braces', latex: '\\left\\{#?\\right\\}' },
      { glyph: '|◻|', label: 'Absolute value', latex: '\\left|#?\\right|' },
      { glyph: 'x⃗', label: 'Vector', latex: '\\vec{#?}' },
      { glyph: 'x̂', label: 'Hat', latex: '\\hat{#?}' },
      { glyph: 'x̄', label: 'Bar (overline)', latex: '\\overline{#?}' },
      // Grids: Tab visits each cell and Ctrl+Enter adds a row, as in a
      // matrix. An aligned line after the first starts at its = sign.
      {
        glyph: '{',
        label: 'Cases (piecewise)',
        latex: '\\begin{cases}#?&#?\\\\#?&#?\\end{cases}',
        render: '\\begin{cases}\\square\\\\\\square\\end{cases}',
      },
      {
        glyph: '=',
        label: 'Aligned equations',
        latex: '\\begin{aligned}#?&=#?\\\\&=#?\\end{aligned}',
        render: '\\begin{aligned}&=\\square\\\\&=\\square\\end{aligned}',
      },
    ],
  },
  {
    name: 'Operators',
    items: [
      { glyph: '×', label: 'Multiplication sign', latex: '\\times' },
      { glyph: '÷', label: 'Division sign', latex: '\\div' },
      { glyph: '±', label: 'Plus-minus sign', latex: '\\pm' },
      { glyph: '∓', label: 'Minus-plus sign', latex: '\\mp' },
      { glyph: '⋅', label: 'Dot operator', latex: '\\cdot' },
      { glyph: '∗', label: 'Asterisk operator', latex: '\\ast' },
      { glyph: '∘', label: 'Composition (ring operator)', latex: '\\circ' },
      { glyph: '∞', label: 'Infinity', latex: '\\infty' },
      { glyph: '∂', label: 'Partial derivative symbol', latex: '\\partial' },
      { glyph: '∇', label: 'Nabla (del)', latex: '\\nabla' },
      // Relations share the chip: one strip stop fewer, and ≤ ≠ ≈ sit
      // beside × ÷ ± where users look for them.
      { glyph: '≤', label: 'Less than or equal to', latex: '\\le' },
      { glyph: '≥', label: 'Greater than or equal to', latex: '\\ge' },
      { glyph: '≠', label: 'Not equal to', latex: '\\ne' },
      { glyph: '≈', label: 'Approximately equal to', latex: '\\approx' },
      { glyph: '≡', label: 'Identical to', latex: '\\equiv' },
      { glyph: '∝', label: 'Proportional to', latex: '\\propto' },
      { glyph: '≪', label: 'Much less than', latex: '\\ll' },
      { glyph: '≫', label: 'Much greater than', latex: '\\gg' },
    ],
  },
  {
    name: 'Greek',
    items: [
      { glyph: 'α', label: 'Greek small letter alpha', latex: '\\alpha' },
      { glyph: 'β', label: 'Greek small letter beta', latex: '\\beta' },
      { glyph: 'γ', label: 'Greek small letter gamma', latex: '\\gamma' },
      { glyph: 'δ', label: 'Greek small letter delta', latex: '\\delta' },
      // MathLive renders \epsilon as the lunate ϵ (and \phi below as ϕ);
      // the keys show what will actually be inserted.
      { glyph: 'ϵ', label: 'Greek small letter epsilon', latex: '\\epsilon' },
      { glyph: 'θ', label: 'Greek small letter theta', latex: '\\theta' },
      { glyph: 'λ', label: 'Greek small letter lambda', latex: '\\lambda' },
      { glyph: 'μ', label: 'Greek small letter mu', latex: '\\mu' },
      { glyph: 'π', label: 'Greek small letter pi', latex: '\\pi' },
      { glyph: 'ρ', label: 'Greek small letter rho', latex: '\\rho' },
      { glyph: 'σ', label: 'Greek small letter sigma', latex: '\\sigma' },
      { glyph: 'ϕ', label: 'Greek small letter phi', latex: '\\phi' },
      { glyph: 'ω', label: 'Greek small letter omega', latex: '\\omega' },
      { glyph: 'Δ', label: 'Greek capital letter delta', latex: '\\Delta' },
      { glyph: 'Σ', label: 'Greek capital letter sigma', latex: '\\Sigma' },
      { glyph: 'Ω', label: 'Greek capital letter omega', latex: '\\Omega' },
    ],
  },
  // The Styles category renders toggle keys for the text styles rather than
  // symbols to insert – see style-keys.ts.
  { name: 'Styles', items: [] },
  {
    name: 'Sets',
    items: [
      { glyph: '∈', label: 'Element of', latex: '\\in' },
      { glyph: '∉', label: 'Not an element of', latex: '\\notin' },
      { glyph: '⊂', label: 'Subset of', latex: '\\subset' },
      { glyph: '⊆', label: 'Subset of or equal to', latex: '\\subseteq' },
      { glyph: '∪', label: 'Union', latex: '\\cup' },
      { glyph: '∩', label: 'Intersection', latex: '\\cap' },
      { glyph: '∅', label: 'Empty set', latex: '\\emptyset' },
      { glyph: '∀', label: 'For all', latex: '\\forall' },
      { glyph: '∃', label: 'There exists', latex: '\\exists' },
      { glyph: 'ℝ', label: 'Set of real numbers', latex: '\\mathbb{R}' },
      { glyph: 'ℤ', label: 'Set of integers', latex: '\\mathbb{Z}' },
      { glyph: 'ℕ', label: 'Set of natural numbers', latex: '\\mathbb{N}' },
      { glyph: 'ℚ', label: 'Set of rational numbers', latex: '\\mathbb{Q}' },
      { glyph: 'ℂ', label: 'Set of complex numbers', latex: '\\mathbb{C}' },
    ],
  },
  {
    name: 'Arrows',
    items: [
      { glyph: '→', label: 'Rightwards arrow', latex: '\\to' },
      { glyph: '←', label: 'Leftwards arrow', latex: '\\leftarrow' },
      { glyph: '↔', label: 'Left right arrow', latex: '\\leftrightarrow' },
      { glyph: '⇒', label: 'Implies', latex: '\\Rightarrow' },
      { glyph: '⇐', label: 'Is implied by', latex: '\\Leftarrow' },
      { glyph: '⇔', label: 'If and only if', latex: '\\Leftrightarrow' },
      { glyph: '↦', label: 'Maps to', latex: '\\mapsto' },
      { glyph: '↑', label: 'Upwards arrow', latex: '\\uparrow' },
      { glyph: '↓', label: 'Downwards arrow', latex: '\\downarrow' },
    ],
  },
  {
    name: 'Functions',
    items: [
      { glyph: 'sin', label: 'Sine function', latex: '\\sin' },
      { glyph: 'cos', label: 'Cosine function', latex: '\\cos' },
      { glyph: 'tan', label: 'Tangent function', latex: '\\tan' },
      { glyph: 'csc', label: 'Cosecant function', latex: '\\csc' },
      { glyph: 'sec', label: 'Secant function', latex: '\\sec' },
      { glyph: 'cot', label: 'Cotangent function', latex: '\\cot' },
      { glyph: 'sin⁻¹', label: 'Inverse sine (arcsine)', latex: '\\arcsin' },
      { glyph: 'cos⁻¹', label: 'Inverse cosine (arccosine)', latex: '\\arccos' },
      { glyph: 'tan⁻¹', label: 'Inverse tangent (arctangent)', latex: '\\arctan' },
      { glyph: '∑', label: 'Summation', latex: '\\sum_{#?}^{#?}' },
      { glyph: '∏', label: 'Product', latex: '\\prod_{#?}^{#?}' },
      { glyph: '∫', label: 'Integral', latex: '\\int_{#?}^{#?}' },
      { glyph: '∬', label: 'Double integral', latex: '\\iint_{#?}^{#?}' },
      { glyph: '∭', label: 'Triple integral', latex: '\\iiint_{#?}^{#?}' },
      { glyph: '∮', label: 'Contour integral', latex: '\\oint_{#?}^{#?}' },
      { glyph: 'lim', label: 'Limit', latex: '\\lim_{#?}' },
      { glyph: 'd/dx', label: 'Derivative', latex: '\\frac{d}{d#?}' },
      { glyph: '∂/∂x', label: 'Partial derivative', latex: '\\frac{\\partial}{\\partial #?}' },
    ],
  },
  // The Matrix category renders quick sizes + the custom size picker rather
  // than a plain symbol grid – see buildMatrixPanel.
  { name: 'Matrix', items: [] },
];

