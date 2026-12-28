import React from 'react';

type Icon = 'copy' | 'expand' | 'ask' | 'external' | 'undo' | 'redo' | 'check' | 'close' | 'edit' | 'share';
const paths: Record<Icon, React.ReactNode> = {
  copy: <><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></>,
  expand: <><path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7"/></>,
  ask: <path d="M20 11a8 8 0 0 1-8 8H6l-3 2 1.4-5A8 8 0 1 1 20 11Z"/>,
  external: <><path d="M13 5h6v6M19 5l-9 9"/><path d="M10 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-4"/></>,
  undo: <><path d="M9 6 4 11l5 5"/><path d="M4 11h10a5 5 0 0 1 0 10"/></>,
  redo: <><path d="m15 6 5 5-5 5"/><path d="M20 11H10a5 5 0 0 0 0 10"/></>,
  check: <path d="m5 12 5 5L19 7"/>, close: <path d="m6 6 12 12M18 6 6 18"/>,
  edit: <><path d="m4 20 4-1 12-12-3-3L5 16Z"/></>,
  share: <><path d="M12 16V4m-5 5 5-5 5 5"/><path d="M5 14v5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5"/></>,
};

// The host client is bundled independently of the standalone stylesheet.
const css = `
.rc-action.rc-action { box-sizing:border-box; display:inline-flex; align-items:center; justify-content:center; gap:6px;
  min-height:30px; padding:5px 11px; border:1px solid rgba(128,145,155,.28); border-radius:999px;
  color:inherit; font:inherit; font-size:13px; font-weight:500; line-height:1.3; text-decoration:none;
  background:linear-gradient(155deg,rgba(255,255,255,.34),rgba(150,170,180,.09));
  box-shadow:inset 0 1px 0 rgba(255,255,255,.45),0 1px 3px rgba(27,46,58,.08);
  backdrop-filter:blur(12px) saturate(135%); -webkit-backdrop-filter:blur(12px) saturate(135%);
  appearance:none; cursor:pointer; transition:background 150ms ease,border-color 150ms ease,box-shadow 150ms ease; }
.rc-action.rc-action:hover { border-color:rgba(105,148,142,.55); background:linear-gradient(155deg,rgba(255,255,255,.48),rgba(113,164,153,.18));
  box-shadow:inset 0 1px 0 rgba(255,255,255,.5),0 2px 8px rgba(27,46,58,.12); }
.rc-action.rc-action:focus-visible { outline:2px solid #719d91; outline-offset:3px; }
.rc-action.rc-action:disabled { opacity:.45; cursor:not-allowed; }
.rc-action svg { width:15px; height:15px; flex:none; }
.rc-action.rc-action[data-primary='true'] { border-color:rgba(105,148,142,.48); background:linear-gradient(155deg,rgba(157,205,188,.27),rgba(113,164,153,.12)); }
.rc-action-row { display:flex; flex-wrap:wrap; gap:6px; align-items:center; }
@media (prefers-color-scheme:dark) {
 .rc-action.rc-action { border-color:rgba(180,201,208,.25); background:linear-gradient(155deg,rgba(205,224,235,.15),rgba(150,170,180,.05));
 box-shadow:inset 0 1px 0 rgba(255,255,255,.13),0 1px 4px rgba(0,0,0,.2); }
 .rc-action.rc-action:hover { background:rgba(160,190,190,.19); }
}
@media (prefers-reduced-motion:reduce) { .rc-action.rc-action { transition:none; } }
@media (forced-colors:active) { .rc-action.rc-action { border:1px solid ButtonText; } }
`;
export function CanvasActionStyles() { return <style>{css}</style>; }
export function CanvasAction({ icon, children, href, onClick, disabled, primary = false }: {
  icon: Icon; children: React.ReactNode; href?: string; onClick?: () => void; disabled?: boolean; primary?: boolean;
}) {
  const content = <><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[icon]}</svg>{children}</>;
  return href
    ? <a className="rc-action" data-primary={primary} href={href} target="_blank" rel="noopener noreferrer">{content}</a>
    : <button type="button" className="rc-action" data-primary={primary} disabled={disabled} onClick={onClick}>{content}</button>;
}
