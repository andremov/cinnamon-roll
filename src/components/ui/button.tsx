import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"
import { Slot } from "radix-ui"

// Sized for a dense desktop window, so smaller than shadcn's defaults
const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-sm text-xs font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:pointer-events-none disabled:text-faint [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        // The one filled button: play
        default: "bg-primary text-primary-foreground hover:brightness-110",
        outline:
          "border bg-popover font-normal hover:border-primary/30 hover:text-highlight faceplate:shadow-[0_1.5px_0_var(--color-keycap-edge)] faceplate:hover:border-foreground afterhours:rounded-full",
        ghost: "text-muted-foreground hover:bg-accent hover:text-foreground",
        link: "font-normal text-muted-foreground hover:text-highlight disabled:invisible",
      },
      size: {
        default: "h-7 px-3",
        xs: "h-5 px-1",
        icon: "size-6",
        // The top bar's buttons, which Faceplate draws as raised keys
        "icon-lg":
          "size-[30px] rounded-md faceplate:size-7 faceplate:border faceplate:bg-popover faceplate:hover:bg-accent faceplate:text-foreground faceplate:shadow-[0_1.5px_0_var(--color-keycap-edge)] afterhours:rounded-full",
      },
    },
    defaultVariants: {
      variant: "outline",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "outline",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
