/**
 * Brand accent colour — the same hex on every platform (the mobile theme and
 * the admin UI use it for the primary action colour). The server colour
 * analysis snaps a dominant colour to this exact value when the brand covers
 * more than half of the analysed area, so clients get a stable brand tint
 * instead of a compressed near-miss.
 */
export const BRAND_COLOR = '#f16031';
