/**
 * Binary min-heap with a caller-supplied comparator.
 *
 * Shared by the routing search (heap-entry priority) and Yen's candidate pool
 * so there is one sift implementation and no duplicated heap code.
 *
 * @template T
 */
export class MinHeap {
  /** @param {(a: T, b: T) => number} compare Negative when `a` should pop first. */
  constructor(compare) {
    /** @type {(a: T, b: T) => number} */
    this.compare = compare;
    /** @type {T[]} */
    this.items = [];
  }

  /** @param {T} value */
  push(value) {
    const items = this.items;
    items.push(value);
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.compare(items[i], items[parent]) >= 0) {
        break;
      }
      [items[i], items[parent]] = [items[parent], items[i]];
      i = parent;
    }
  }

  /** @returns {T|undefined} */
  pop() {
    const items = this.items;
    if (items.length === 0) {
      return undefined;
    }
    const top = items[0];
    const last = items.pop();
    if (items.length > 0 && last !== undefined) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const left = i * 2 + 1;
        const right = left + 1;
        let smallest = i;
        if (left < items.length && this.compare(items[left], items[smallest]) < 0) {
          smallest = left;
        }
        if (right < items.length && this.compare(items[right], items[smallest]) < 0) {
          smallest = right;
        }
        if (smallest === i) {
          break;
        }
        [items[i], items[smallest]] = [items[smallest], items[i]];
        i = smallest;
      }
    }
    return top;
  }

  get size() {
    return this.items.length;
  }
}
