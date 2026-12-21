import DialogBase from "./Dialog";
import DialogAlert from "./DialogAlert";
import DialogConfirm from "./DialogConfirm";
import DialogPrompt from "./DialogPrompt";

// Dialog.Confirm reads as what it is at the call site, and keeps the family to one import.
const Dialog = Object.assign(DialogBase, { Alert: DialogAlert, Confirm: DialogConfirm, Prompt: DialogPrompt });

export default Dialog;
export { Dialog, DialogAlert, DialogConfirm, DialogPrompt };
export { DialogActions } from "./Dialog";
export { ask, confirm, prompt, DialogHost } from "./DialogHost";
export type { DialogProps, DialogActionsProps } from "./Dialog";
export type { AlertAction, AskOptions, DialogAlertProps } from "./DialogAlert";
export type { ConfirmAnswer, ConfirmOptions, DialogConfirmProps } from "./DialogConfirm";
export type { PromptOptions, DialogPromptProps } from "./DialogPrompt";
