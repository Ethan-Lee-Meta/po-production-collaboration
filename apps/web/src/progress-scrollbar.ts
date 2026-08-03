const SOURCE_SELECTOR = ".node-matrix-scroll";
const BAR_ATTRIBUTE = "data-progress-floating-scroll";

class ProgressMatrixScrollbar {
  private source: HTMLElement | null = null;
  private sourceAbortController: AbortController | null = null;
  private sourceResizeObserver: ResizeObserver | null = null;
  private readonly root: HTMLElement;
  private readonly viewport: HTMLElement;
  private readonly spacer: HTMLElement;
  private readonly previousButton: HTMLButtonElement;
  private readonly nextButton: HTMLButtonElement;
  private animationFrame = 0;
  private syncing = false;

  constructor() {
    this.root = document.createElement("aside");
    this.root.className = "progress-floating-scroll";
    this.root.setAttribute(BAR_ATTRIBUTE, "");
    this.root.setAttribute("aria-label", "完整进度横向滚动控制");
    this.root.setAttribute("aria-hidden", "true");
    this.root.innerHTML = `
      <button class="progress-floating-scroll__button" type="button" data-scroll-direction="previous" aria-label="向左查看前面的生产节点">‹</button>
      <span class="progress-floating-scroll__hint">左右拖动查看全部 12 个节点</span>
      <div class="progress-floating-scroll__viewport" tabindex="0" aria-label="完整进度横向滚动条">
        <div class="progress-floating-scroll__spacer"></div>
      </div>
      <button class="progress-floating-scroll__button" type="button" data-scroll-direction="next" aria-label="向右查看后面的生产节点">›</button>
    `;

    const viewport = this.root.querySelector<HTMLElement>(
      ".progress-floating-scroll__viewport",
    );
    const spacer = this.root.querySelector<HTMLElement>(
      ".progress-floating-scroll__spacer",
    );
    const previousButton = this.root.querySelector<HTMLButtonElement>(
      '[data-scroll-direction="previous"]',
    );
    const nextButton = this.root.querySelector<HTMLButtonElement>(
      '[data-scroll-direction="next"]',
    );
    if (!viewport || !spacer || !previousButton || !nextButton) {
      throw new Error("Progress scrollbar controls could not be created");
    }

    this.viewport = viewport;
    this.spacer = spacer;
    this.previousButton = previousButton;
    this.nextButton = nextButton;
    document.body.append(this.root);

    this.viewport.addEventListener("scroll", () => {
      if (!this.source || this.syncing) return;
      this.syncing = true;
      this.source.scrollLeft = this.viewport.scrollLeft;
      this.syncing = false;
      this.updateButtons();
    });
    this.previousButton.addEventListener("click", () => this.scrollByPage(-1));
    this.nextButton.addEventListener("click", () => this.scrollByPage(1));

    window.addEventListener("scroll", () => this.scheduleUpdate(), {
      passive: true,
    });
    window.addEventListener("resize", () => this.scheduleUpdate(), {
      passive: true,
    });

    const documentObserver = new MutationObserver(() => this.scheduleUpdate());
    documentObserver.observe(document.body, {
      attributes: true,
      attributeFilter: ["class"],
      childList: true,
      subtree: true,
    });

    this.scheduleUpdate();
  }

  private scheduleUpdate(): void {
    if (this.animationFrame) return;
    this.animationFrame = window.requestAnimationFrame(() => {
      this.animationFrame = 0;
      this.update();
    });
  }

  private update(): void {
    const candidate = document.querySelector<HTMLElement>(SOURCE_SELECTOR);
    if (candidate !== this.source) this.bindSource(candidate);

    if (!this.source) {
      this.setVisible(false);
      return;
    }

    const sourceMaximum = Math.max(
      0,
      this.source.scrollWidth - this.source.clientWidth,
    );
    this.spacer.style.width = `${sourceMaximum + this.viewport.clientWidth}px`;
    if (!this.syncing && this.viewport.scrollLeft !== this.source.scrollLeft) {
      this.viewport.scrollLeft = this.source.scrollLeft;
    }

    const rect = this.source.getBoundingClientRect();
    const verticalIntersection =
      rect.top < window.innerHeight - 70 && rect.bottom > 90;
    const hasHorizontalOverflow = sourceMaximum > 2;
    const overlayOpen = document.body.classList.contains("overlay-open");

    this.setVisible(
      verticalIntersection && hasHorizontalOverflow && !overlayOpen,
    );
    this.updateButtons();
  }

  private bindSource(source: HTMLElement | null): void {
    this.sourceAbortController?.abort();
    this.sourceResizeObserver?.disconnect();
    this.sourceAbortController = null;
    this.sourceResizeObserver = null;
    this.source = source;

    if (!source) return;

    const controller = new AbortController();
    this.sourceAbortController = controller;
    source.addEventListener(
      "scroll",
      () => {
        if (this.syncing) return;
        this.syncing = true;
        this.viewport.scrollLeft = source.scrollLeft;
        this.syncing = false;
        this.updateButtons();
      },
      { passive: true, signal: controller.signal },
    );

    this.sourceResizeObserver = new ResizeObserver(() => this.scheduleUpdate());
    this.sourceResizeObserver.observe(source);
    const table = source.querySelector(".node-matrix");
    if (table) this.sourceResizeObserver.observe(table);
  }

  private scrollByPage(direction: -1 | 1): void {
    if (!this.source) return;
    const distance = Math.max(this.source.clientWidth * 0.82, 320);
    this.source.scrollTo({
      left: this.source.scrollLeft + distance * direction,
      behavior: "smooth",
    });
  }

  private updateButtons(): void {
    if (!this.source) {
      this.previousButton.disabled = true;
      this.nextButton.disabled = true;
      return;
    }
    const maximum = Math.max(
      0,
      this.source.scrollWidth - this.source.clientWidth,
    );
    this.previousButton.disabled = this.source.scrollLeft <= 1;
    this.nextButton.disabled = this.source.scrollLeft >= maximum - 1;
  }

  private setVisible(visible: boolean): void {
    this.root.classList.toggle("is-visible", visible);
    this.root.setAttribute("aria-hidden", visible ? "false" : "true");
  }
}

new ProgressMatrixScrollbar();
