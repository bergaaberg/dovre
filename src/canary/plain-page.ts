/** A page with one thing to say, outside the workspace. With `then` it moves on by itself, without a script. */
import { html } from "../html.ts";

export type PlainPage = {
  title: string;
  text: string;
  /** Where to go from here. `away` leaves Dovre: `partial-nav.ts` goes straight there. */
  link?: { href: string; label: string; away?: boolean };
  /** Go there without a press. */
  then?: boolean;
};

export const plainPage = ({ title, text, link, then }: PlainPage) => html`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title} · Dovre</title>${link && then ? html`<meta http-equiv="refresh" content="${`0;url=${link.href}`}">` : ""}<link rel="stylesheet" href="/canary.css"></head><body class="cx"><main><section class="cx-section"><h1>${title}</h1><p>${text}</p>${link ? html`<p>${link.away ? html`<a data-leave href="${link.href}">${link.label}</a>` : html`<a href="${link.href}">${link.label}</a>`}</p>` : ""}</section></main></body></html>`;
