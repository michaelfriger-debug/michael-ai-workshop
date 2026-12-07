import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { QuickWhispers } from '@/components/telephony/QuickWhispers';
import { DEFAULT_QUICK_WHISPERS, addQuickWhisper, removeQuickWhisper } from '@/lib/telephonyWhispers';

afterEach(cleanup);

function Harness() {
  const [list, setList] = useState([...DEFAULT_QUICK_WHISPERS]);
  return <QuickWhispers whispers={list} onChange={setList} />;
}

describe('custom quick whispers', () => {
  it('allows many additions without a preset count cap', () => {
    let list = [...DEFAULT_QUICK_WHISPERS];
    for (let i = 0; i < 250; i++) list = addQuickWhisper(list, `הנחיה ${i}`);
    expect(list).toHaveLength(253);
    expect(new Set(list.map((item) => item.id)).size).toBe(253);
  });
  it('removes only the selected item and allows removing all defaults', () => {
    const list = removeQuickWhisper(DEFAULT_QUICK_WHISPERS, 2);
    expect(list.map((item) => item.id)).toEqual([1, 3]);
    expect(DEFAULT_QUICK_WHISPERS.reduce((items, item) => removeQuickWhisper(items, item.id), [...DEFAULT_QUICK_WHISPERS])).toEqual([]);
  });
  it('rejects blank additions', () => {
    expect(addQuickWhisper(DEFAULT_QUICK_WHISPERS, '   ')).toBe(DEFAULT_QUICK_WHISPERS);
  });
  it('adds and removes a custom instruction through the controls', () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText('הנחיה חדשה'), { target: { value: 'תבקשי פרטים נוספים' } });
    fireEvent.click(screen.getByRole('button', { name: 'הוסף הנחיה' }));
    expect(screen.getByRole('button', { name: 'תבקשי פרטים נוספים' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'הסר הנחיה: תבקשי פרטים נוספים' }));
    expect(screen.queryByRole('button', { name: 'תבקשי פרטים נוספים' })).toBeNull();
  });
  it('selecting a preset prepares a draft and cannot send a live mutation', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: '⏰ אני חוזר אליו עוד חצי שעה' }));
    expect(screen.getByLabelText('לחישה חופשית למאיה')).toHaveValue('⏰ אני חוזר אליו עוד חצי שעה');
    expect(screen.getByRole('button', { name: 'שלח לחישה — לא מחובר' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'השתלט על השיחה — לא מחובר' })).toBeDisabled();
  });
});