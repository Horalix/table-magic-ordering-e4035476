import { describe, expect, it } from 'vitest';
import { categoriesOff, categoriesOnMenu, categoryFlip, categoryState } from './category-switch';

const sections = [
  { id: 's-pizza', category_id: 'c-pizza' },
  { id: 's-pasta', category_id: 'c-pasta' },
  { id: 's-risotto', category_id: 'c-pasta' },
  { id: 's-empty', category_id: 'c-new' },
];
const dish = (subcategory_id: string, is_available: boolean | null) => ({ subcategory_id, is_available });

describe('which categories guests stop seeing', () => {
  it('a category whose every dish is off', () => {
    expect(categoriesOff(sections, [dish('s-pizza', false), dish('s-pizza', false), dish('s-pasta', true)])).toEqual(new Set(['c-pizza']));
  });

  it('not a category with one dish still on, even in another section', () => {
    expect(categoriesOff(sections, [dish('s-pasta', false), dish('s-risotto', true)])).toEqual(new Set());
  });

  it('not a category with a whole section sold out but another section on offer', () => {
    expect(categoriesOff(sections, [dish('s-pasta', false), dish('s-pasta', false), dish('s-risotto', true)])).toEqual(new Set());
  });

  it('not a category with no dishes yet, which the menu has always shown', () => {
    expect(categoriesOff(sections, [dish('s-pizza', true)])).toEqual(new Set());
  });

  it('counts a dish with no availability recorded as on offer, as the guest menu does', () => {
    expect(categoriesOff(sections, [dish('s-pizza', null)])).toEqual(new Set());
  });

  it('ignores a dish whose section it does not know', () => {
    expect(categoriesOff(sections, [dish('s-elsewhere', false), dish('s-pizza', true)])).toEqual(new Set());
  });

  it('keeps the menu order of the others', () => {
    const cats = [{ id: 'c-pizza' }, { id: 'c-pasta' }, { id: 'c-new' }];
    expect(categoriesOnMenu(cats, new Set(['c-pasta']))).toEqual([{ id: 'c-pizza' }, { id: 'c-new' }]);
    expect(categoriesOnMenu(cats, new Set())).toEqual(cats);
  });
});

describe('the category switch in the admin', () => {
  const d = (id: string, is_available: boolean) => ({ id, is_available });

  it('is on while any dish is on offer, off when none is, and neither without dishes', () => {
    expect(categoryState([d('a', true), d('b', false)])).toBe('on');
    expect(categoryState([d('a', false), d('b', false)])).toBe('off');
    expect(categoryState([])).toBe('empty');
  });

  it('turning off takes off only the dishes still on offer', () => {
    expect(categoryFlip([d('a', true), d('b', false), d('c', true)])).toEqual({
      next: false,
      changes: [{ id: 'a', was: true }, { id: 'c', was: true }],
    });
  });

  it('turning on puts every dish back', () => {
    expect(categoryFlip([d('a', false), d('b', false)])).toEqual({
      next: true,
      changes: [{ id: 'a', was: false }, { id: 'b', was: false }],
    });
  });
});
