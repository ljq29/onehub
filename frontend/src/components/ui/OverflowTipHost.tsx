import React, { useEffect } from 'react';

const TIP_ID = 'hub-overflow-tip';

/**
 * Delegated hover tooltip for elements carrying `data-tip`.
 * Elements marked with `.hub-truncate-tip` only show the tip when their text is
 * actually clipped; tags, stat pills and protocol labels always show their full
 * description.
 */
export const OverflowTipHost: React.FC = () => {
  useEffect(() => {
    const tip = document.createElement('div');
    tip.id = TIP_ID;
    tip.setAttribute('role', 'tooltip');
    document.body.appendChild(tip);

    let active: Element | null = null;
    let timer: number | undefined;

    const hide = () => {
      window.clearTimeout(timer);
      active = null;
      tip.classList.remove('visible');
      tip.style.display = 'none';
    };

    const position = (el: Element) => {
      tip.style.display = 'block';
      const rect = el.getBoundingClientRect();
      const tipRect = tip.getBoundingClientRect();
      let top = rect.top - tipRect.height - 8;
      if (top < 8) {
        top = Math.min(window.innerHeight - tipRect.height - 8, rect.bottom + 8);
      }
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - tipRect.width - 8));
      tip.style.left = `${Math.round(left)}px`;
      tip.style.top = `${Math.round(top)}px`;
    };

    const onOver = (event: MouseEvent) => {
      const target = event.target as Element | null;
      const el = target?.closest?.('[data-tip]') ?? null;
      if (el === active) return;
      window.clearTimeout(timer);
      tip.classList.remove('visible');
      tip.style.display = 'none';
      active = el;
      if (!el) return;
      timer = window.setTimeout(() => {
        if (active !== el) return;
        const text = el.getAttribute('data-tip');
        if (!text) return;
        if (el.classList.contains('hub-truncate-tip') && !(el.scrollWidth > el.clientWidth + 1)) {
          return;
        }
        tip.textContent = text;
        tip.classList.add('visible');
        position(el);
      }, 110);
    };

    const onOut = (event: MouseEvent) => {
      const target = event.target as Element | null;
      const el = target?.closest?.('[data-tip]') ?? null;
      if (!el || el !== active) return;
      if (event.relatedTarget && el.contains(event.relatedTarget as Node)) return;
      hide();
    };

    document.addEventListener('mouseover', onOver);
    document.addEventListener('mouseout', onOut);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);

    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('mouseover', onOver);
      document.removeEventListener('mouseout', onOut);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
      tip.remove();
    };
  }, []);

  return null;
};

export default OverflowTipHost;
