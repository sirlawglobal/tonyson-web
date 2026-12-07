'use client';

import { motion, useReducedMotion } from 'framer-motion';

/** A short burst of confetti for a successful payment. Renders nothing for people who prefer reduced motion. */
export function Confetti() {
  const reduce = useReducedMotion();
  if (reduce) return null;
  const colors = ['#bb0000', '#0a9be8', '#0a2a6b', '#e80000', '#f59e0b'];
  return (
    <div className="pointer-events-none fixed inset-0 z-[60] overflow-hidden" aria-hidden>
      {Array.from({ length: 36 }, (_, i) => (
        <motion.span key={i} className="absolute top-0 h-3 w-2 rounded-sm" style={{ left: `${(i * 97) % 100}%`, background: colors[i % colors.length] }}
          initial={{ y: -20, opacity: 1, rotate: 0 }} animate={{ y: '105vh', opacity: [1, 1, 0], rotate: 360 + i * 20 }} transition={{ duration: 2.4 + (i % 5) * 0.3, delay: (i % 8) * 0.05, ease: 'easeIn' }} />
      ))}
    </div>
  );
}
