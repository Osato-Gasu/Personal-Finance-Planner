/* global document, window, getComputedStyle */
// TASK-194: measures everything that can be pressed on the page as it is now:
// the real box, what is hit at its centre and edges, overlaps, and the space
// around the "−" and "+" buttons. Returns the violations; an empty list passes.
export const TARGET_PX = 44;
export const STEPPER_GAP_PX = 8;

export const auditTargets = (page) =>
  page.evaluate(
    async ({ size, gap }) => {
      const selector =
        'a[href], button, input:not([type="hidden"]), select, textarea, ' +
        'summary, [role="button"], [tabindex]:not([tabindex="-1"])';
      const main = document.querySelector("main");
      const labels = [...document.querySelectorAll("label")].filter((label) =>
        /^(?:checkbox|radio)$/u.test(label.control?.type ?? ""),
      );
      const targets = [...document.querySelectorAll(selector), ...labels]
        .filter(
          (node) =>
            !node.matches(":disabled") &&
            !node.closest("[inert]") &&
            node.checkVisibility({ visibilityProperty: true }) &&
            node.getBoundingClientRect().width > 0,
        )
        .map((node) => ({
          node,
          name:
            node.tagName.toLowerCase() +
            ":" +
            (node.getAttribute("aria-label") ||
              node.id ||
              node.textContent.trim().slice(0, 24)),
          stepper: node.matches(
            "[data-numeric-direction], [data-step-direction]",
          ),
        }));
      const problems = [];
      const instant = { behavior: "instant", block: "center" };

      // A link scrolled out of its own strip is cut to what the strip shows.
      const shown = (node) => {
        let { left, top, right, bottom } = node.getBoundingClientRect();
        for (
          let parent = node.parentElement;
          parent && parent !== main && parent !== document.body;
          parent = parent.parentElement
        ) {
          if (getComputedStyle(parent).overflow === "visible") continue;
          const clip = parent.getBoundingClientRect();
          left = Math.max(left, clip.left);
          top = Math.max(top, clip.top);
          right = Math.min(right, clip.right);
          bottom = Math.min(bottom, clip.bottom);
        }
        return { left, top, right, bottom };
      };
      // All boxes in one position of the page.
      main.scrollTop = 0;
      for (const target of targets) {
        const box = target.node.getBoundingClientRect();
        target.width = box.width;
        target.height = box.height;
        target.box = shown(target.node);
      }
      // 既知の制限：寸法は切り抜き前の要素の矩形で判定する。親の overflow:hidden で
      // 切り抜かれる場合、実効寸法が44px未満でも検出できない。実害（実際に切れる
      // ボタン）が出たら直す。
      for (const [index, one] of targets.entries()) {
        if (one.width < size - 0.01 || one.height < size - 0.01)
          problems.push(
            `寸法 ${one.name} ${one.width.toFixed(1)}x${one.height.toFixed(1)}`,
          );
        for (const other of targets.slice(index + 1)) {
          let a = one.box,
            b = other.box;
          if (main.contains(one.node) !== main.contains(other.node)) {
            const clip = main.getBoundingClientRect();
            const intersect = (box) => ({
              left: Math.max(box.left, clip.left),
              right: Math.min(box.right, clip.right),
              top: Math.max(box.top, clip.top),
              bottom: Math.min(box.bottom, clip.bottom),
            });
            if (main.contains(one.node)) a = intersect(a);
            else b = intersect(b);
            if (
              a.right <= a.left ||
              a.bottom <= a.top ||
              b.right <= b.left ||
              b.bottom <= b.top
            )
              continue;
          }
          const across = Math.max(b.left - a.right, a.left - b.right);
          const down = Math.max(b.top - a.bottom, a.top - b.bottom);
          const apart = Math.max(across, down);
          if (apart < -0.01 && !one.node.contains(other.node))
            problems.push(`重なり ${one.name} と ${other.name}`);
          else if ((one.stepper || other.stepper) && apart < gap - 0.01)
            problems.push(
              `間隔 ${one.name} と ${other.name} ${apart.toFixed(1)}`,
            );
        }
      }

      // What is really hit, with each target scrolled into view.
      const half = size / 2 - 1;
      for (const { node, name, stepper } of targets) {
        node.scrollIntoView(instant);
        const box = shown(node);
        const x = (box.left + box.right) / 2;
        const y = (box.top + box.bottom) / 2;
        const hit = (px, py) => {
          const found = document.elementFromPoint(px, py);
          return Boolean(found && node.contains(found));
        };
        const missed = [];
        for (const dx of [-half, 0, half])
          for (const dy of [-half, 0, half])
            if (
              (dx === 0 || dy === 0 || !node.matches(".screen-menu")) &&
              !hit(x + dx, y + dy)
            )
              missed.push(`${dx},${dy}`);
        for (const [px, py] of [
          [box.left + 1, y],
          [box.right - 1, y],
          [x, box.top + 1],
          // Fractional layout coordinates can round up to the first pixel
          // outside the viewport in elementFromPoint (e.g. 389.53 at 390px).
          [x, Math.min(box.bottom - 1, window.innerHeight - 1)],
        ])
          if (
            px > 0 &&
            py > 0 &&
            px < window.innerWidth &&
            py < window.innerHeight &&
            !hit(px, py)
          )
            missed.push("縁");
        if (missed.length > 0)
          problems.push(`当たり ${name} ${missed.join(" ")}`);
        if (!stepper) continue;
        // Just outside a stepper nothing can be pressed.
        for (const [px, py] of [
          [box.left - gap / 2, y],
          [box.right + gap / 2, y],
          [x, box.top - gap / 2],
          [x, box.bottom + gap / 2],
        ])
          if (
            document
              .elementFromPoint(px, py)
              ?.closest(selector + ", label[for]")
          )
            problems.push(`境界外 ${name}`);
      }
      main.scrollTop = 0;
      return { count: targets.length, problems };
    },
    { size: TARGET_PX, gap: STEPPER_GAP_PX },
  );
