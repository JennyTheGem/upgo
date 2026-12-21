import ButtonBase from "./Button";
import ButtonGroup from "./ButtonGroup";

// Button.Group reads as what it is at the call site, and keeps the pair to one import.
const Button = Object.assign(ButtonBase, { Group: ButtonGroup });

export default Button;
export { Button, ButtonGroup };
export { default as Switch } from "./Switch";
export type { ButtonProps, ButtonTone, ButtonShape, ButtonSize, ButtonWeight, HoldFrom } from "./Button";
export type { ButtonGroupProps } from "./ButtonGroup";
export type { SwitchProps } from "./Switch";
