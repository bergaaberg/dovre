/**
 * Renderer for 1C `ActionDescriptor[]` confirmation cards (#663).
 *
 * Workspace renders confirmed `POST /act` forms using `ConfirmSubmit`. On a record with much
 * to read they wait behind one "Actions" button, so the record comes first.
 * Terminal renders read-only hints only — never executes or renders write forms.
 */
import { html } from "../html.ts";
import { ConfirmSubmit, type Child } from "../ui/kit.ts";
import type { ActionDescriptor, ActionField } from "./blocks.ts";
import type { Skin } from "./view.ts";

export type ActionFeedback = { ok: boolean; message: string };

function renderField(field: ActionField): Child {
  const inputName = `field_${field.name}`;
  if (field.kind === "select") {
    return html`<label class="cx-action-field">${field.label} <select name="${inputName}">
      ${(field.options ?? []).map((opt) =>
        html`<option value="${opt.value}"${opt.value === field.defaultValue ? html` selected` : ""}>${opt.label}</option>`,
      )}
    </select></label>`;
  }
  if (field.kind === "checkbox") {
    return html`<label class="cx-action-field"><input type="checkbox" name="${inputName}"${field.defaultValue === "true" ? html` checked` : ""}> ${field.label}</label>`;
  }
  if (field.kind === "textarea") {
    const area = html`<textarea${field.assist ? html` class="cx-assist-input" data-assist-pack="${field.assist.pack}" data-assist-action="${field.assist.action}"${field.assist.format ? html` data-assist-format="true"` : ""} autocapitalize="off" autocomplete="off" autocorrect="off" spellcheck="false"` : ""} name="${inputName}" rows="6"${field.placeholder ? html` placeholder="${field.placeholder}"` : ""}${field.required ? html` required` : ""} maxlength="${field.maxLength ?? 500}">${field.defaultValue ?? ""}</textarea>`;
    return html`<label class="cx-action-field cx-action-long">${field.label} ${field.assist ? html`<span class="cx-assist-wrap">${area}</span>` : area}</label>`;
  }
  const textInput = html`<input type="text"${field.assist ? html` class="cx-assist-input" data-assist-pack="${field.assist.pack}" data-assist-action="${field.assist.action}"${field.assist.format ? html` data-assist-format="true"` : ""} autocapitalize="off" autocomplete="off" autocorrect="off" spellcheck="false"` : ""} name="${inputName}" value="${field.defaultValue ?? ""}"${field.placeholder ? html` placeholder="${field.placeholder}"` : ""}${field.required ? html` required` : ""} maxlength="${field.maxLength ?? 500}">`;
  return html`<label class="cx-action-field">${field.label} ${field.assist ? html`<span class="cx-assist-wrap">${textInput}</span>` : textInput}</label>`;
}

export function renderActions(
  actions: readonly ActionDescriptor[],
  opts: {
    command: string;
    terminal: boolean;
    feedback?: ActionFeedback;
    skin?: Skin;
    from?: string;
    /** Behind one "Actions" button, for a record with much to read. */
    menu?: boolean;
  },
): Child {
  if (actions.length === 0 && (opts.terminal || !opts.feedback)) return "";
  if (opts.terminal) {
    return html`<section><h2>Actions (Workspace only)</h2>${actions.map((a) =>
      html`<div class="cx-line"><span>${a.label}<small>Requires confirmation in Workspace</small></span></div>`,
    )}</section>`;
  }
  const form = (a: ActionDescriptor) => html`<form method="post" action="/act" class="cx-action-form">
      <input type="hidden" name="command" value="${opts.command}">
      <input type="hidden" name="actionId" value="${a.id}">
      <input type="hidden" name="op" value="${a.op}">
      <input type="hidden" name="version" value="${a.version}">
      <input type="hidden" name="mode" value="workspace">
      ${opts.skin && opts.skin !== "editorial" ? html`<input type="hidden" name="skin" value="${opts.skin}">` : ""}
      ${opts.from ? html`<input type="hidden" name="from" value="${opts.from}">` : ""}
      ${(a.fields ?? []).map(renderField)}
      ${ConfirmSubmit({
        label: a.label,
        question: a.question,
        kind: a.writeKind,
        primary: a.tone === "accent" || a.tone === "ok",
        danger: a.tone === "bad",
        more: "",
      })}
    </form>`;
  const list = html`<div class="cx-actions">${actions.map(form)}</div>`;
  return html`<div class="cx-rex">
    ${opts.feedback
      ? html`<p role="${opts.feedback.ok ? "status" : "alert"}" class="${opts.feedback.ok ? "cx-tone-ok" : "cx-tone-bad"}">${opts.feedback.message}</p>`
      : ""}
    ${opts.menu && actions.length > 0 ? html`<details class="cx-act-menu"><summary>Actions</summary>${list}</details>` : list}
  </div>`;
}
