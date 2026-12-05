import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

/*
  HUD-dark button, the only button look in the app (DESIGN.md "Buttons").
  Use <Button variant size>, or buttonVariants() on a Link or a native
  <button> that must stay native.
  - primary: amber fill, on-primary text. One per view.
  - secondary: amber outline on dark.
  - ghost: the quiet look, ink-dim text, hover fill.
  - danger: red outline for destructive actions, never solid.
  Heights 28 / 32 / 36; under 640px every button is at least 44px tall.
*/
const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-md border border-transparent text-sm font-medium whitespace-nowrap transition-all outline-none max-sm:min-h-11 disabled:pointer-events-none disabled:opacity-40 aria-disabled:pointer-events-none aria-disabled:opacity-40 [&_svg]:pointer-events-none [&_svg]:shrink-0 ring-amber",
  {
    variants: {
      variant: {
        primary:
          "bg-[var(--amber)] text-[var(--on-primary)] hover:bg-[var(--amber-soft)] hover:shadow-[0_0_14px_var(--amber-glow)]",
        secondary:
          "border-[rgba(217,119,6,0.35)] bg-transparent text-[var(--amber-soft)] hover:bg-[rgba(217,119,6,0.08)]",
        ghost:
          "bg-transparent text-[var(--ink-dim)] hover:text-[var(--ink)] hover:bg-[rgba(245,239,225,0.04)]",
        danger:
          "border-[color-mix(in_oklab,var(--danger)_50%,transparent)] bg-transparent text-[var(--danger-ink)] hover:bg-[color-mix(in_oklab,var(--danger)_8%,transparent)]",
      },
      size: {
        sm: "h-7 px-2.5 text-xs",
        md: "h-8 px-3",
        lg: "h-9 px-3.5",
        icon: "h-8 w-8 p-0 max-sm:min-w-11",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "md",
    },
  },
);

function Button({
  className,
  variant,
  size,
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
