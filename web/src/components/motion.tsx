import { motion, useReducedMotion, type HTMLMotionProps } from "motion/react";

/** Shared easing for the whole app: quick start, soft landing. */
export const easeOutSoft = [0.22, 1, 0.36, 1] as const;

/** Fades and lifts content in when it enters the viewport. */
export function Reveal({
  delay = 0,
  y = 14,
  once = true,
  children,
  ...rest
}: { delay?: number; y?: number; once?: boolean } & HTMLMotionProps<"div">) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      initial={reduce ? false : { opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once, margin: "-40px" }}
      transition={{ duration: 0.55, ease: easeOutSoft, delay }}
      {...rest}
    >
      {children}
    </motion.div>
  );
}

/** Parent that staggers its <StaggerItem> children. */
export function Stagger({
  gap = 0.07,
  delay = 0,
  children,
  ...rest
}: { gap?: number; delay?: number } & HTMLMotionProps<"div">) {
  return (
    <motion.div
      initial="hidden"
      whileInView="show"
      viewport={{ once: true, margin: "-40px" }}
      variants={{ hidden: {}, show: { transition: { staggerChildren: gap, delayChildren: delay } } }}
      {...rest}
    >
      {children}
    </motion.div>
  );
}

export function StaggerItem({ children, ...rest }: HTMLMotionProps<"div">) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      variants={{
        hidden: reduce ? { opacity: 1 } : { opacity: 0, y: 10 },
        show: { opacity: 1, y: 0, transition: { duration: 0.45, ease: easeOutSoft } },
      }}
      {...rest}
    >
      {children}
    </motion.div>
  );
}

/** Wraps a route so each screen fades in on navigation. */
export function PageTransition({ children }: { children: React.ReactNode }) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      initial={reduce ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.35, ease: easeOutSoft }}
    >
      {children}
    </motion.div>
  );
}
