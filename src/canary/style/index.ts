import { BLOCKS_CSS } from "./blocks.ts";
import { CONTROLS_CSS } from "./controls.ts";
import { MOTION_CSS } from "./motion.ts";
import { MOBILE_CSS } from "./mobile.ts";
import { PANES_CSS } from "./panes.ts";
import { SHELL_CSS } from "./shell.ts";
import { TERMINAL_CSS } from "./terminal.ts";
import { TOKENS_CSS } from "./tokens.ts";

/** Only the isolated canary serves these rules. Keep the production stylesheet hash stable. */
export const CANARY_STYLE = TOKENS_CSS + SHELL_CSS + BLOCKS_CSS + CONTROLS_CSS + TERMINAL_CSS + MOBILE_CSS + PANES_CSS + MOTION_CSS;
