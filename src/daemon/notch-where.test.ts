import { describe, expect, test } from 'bun:test';
import { notchApprovalWhere, notchFrontReads, notchPlaceSentence, notchPressReads, type NotchWhereDeps } from './notch-where.ts';

const request = (tool: string, args: unknown) => ({ tool_name: tool, tool_arguments: JSON.stringify(args) });

function machine(reply: unknown, seen = true, allowed = true, says = true) {
  const asked: { target: string; params: Record<string, unknown> }[] = [];
  const deps: NotchWhereDeps = {
    allowed: () => allowed,
    target: (explicit) => (typeof explicit === 'string' ? explicit : 'desk-pc'),
    seen: () => seen,
    says: () => says,
    ask: async (target, params) => { asked.push({ target, params }); return reply; },
  };
  return { deps, asked };
}

describe('where on the screen an approval would land', () => {
  test('a click on an element is named by the element and its window', async () => {
    const { deps, asked } = machine({ element_role: 'Button', element_name: 'Send', window_title: 'Inbox - Outlook', process_name: 'olk' });
    expect(await notchApprovalWhere(request('desktop_click', { element_id: 12 }), deps))
      .toEqual({ place: 'Button "Send" in "Inbox - Outlook" (olk)', pays: false });
    expect(asked).toEqual([{ target: 'desk-pc', params: { element_id: 12 } }]);
  });

  test('a click at a place asks what is at that place, as the same share of the screen', async () => {
    const { deps, asked } = machine({ element_role: 'Hyperlink', element_name: 'Library', window_title: 'Steam', process_name: 'steamwebhelper' });
    expect(await notchApprovalWhere(request('desktop_pointer', { x: 500, y: 250, target: 'other-pc' }), deps))
      .toEqual({ place: 'Hyperlink "Library" in "Steam" (steamwebhelper)', pays: false });
    expect(asked).toEqual([{ target: 'other-pc', params: { fx: 0.5, fy: 0.25 } }]);
  });

  test('a click that lands on something that reads as a payment is said to pay; looking at it or scrolling over it is not', async () => {
    const buy = { element_role: 'Hyperlink', element_name: 'Buy now', window_title: 'Store', process_name: 'steamwebhelper' };
    expect(await notchApprovalWhere(request('desktop_pointer', { x: 500, y: 250 }), machine(buy).deps))
      .toEqual({ place: 'Hyperlink "Buy now" in "Store" (steamwebhelper)', pays: true });
    expect((await notchApprovalWhere(request('desktop_click', { element_id: 3 }), machine(buy).deps))!.pays).toBe(true);
    expect((await notchApprovalWhere(request('desktop_click', { element_id: 3, action: 'double_click' }), machine(buy).deps))!.pays).toBe(true);
    for (const action of ['scroll_down', 'right_click', 'drag']) {
      const args = { x: 500, y: 250, action, to_x: 600, to_y: 300 };
      expect((await notchApprovalWhere(request('desktop_pointer', args), machine(buy).deps))!.pays).toBe(false);
    }
    expect((await notchApprovalWhere(request('desktop_click', { element_id: 3, action: 'get_value' }), machine(buy).deps))!.pays).toBe(false);
    // An ordinary button does not pay.
    const send = { element_role: 'Button', element_name: 'Send', window_title: 'Inbox - Outlook', process_name: 'olk' };
    expect((await notchApprovalWhere(request('desktop_click', { element_id: 3 }), machine(send).deps))!.pays).toBe(false);
  });

  test('with screen awareness off the screen is not read, for this either', async () => {
    const { deps, asked } = machine({ window_title: 'Bank', process_name: 'chrome' }, true, false);
    expect(await notchApprovalWhere(request('desktop_type', { text: 'hello' }), deps)).toBeNull();
    expect(await notchApprovalWhere(request('desktop_click', { element_id: 3 }), deps)).toBeNull();
    expect(asked).toEqual([]);
  });

  test('typed text and keys with no element go to the window in front, and it is named as that', async () => {
    const { deps, asked } = machine({ window_title: 'Checkout - Google Chrome', process_name: 'chrome' });
    expect(await notchApprovalWhere(request('desktop_press_keys', { keys: 'enter' }), deps))
      .toEqual({ place: 'the window in front, "Checkout - Google Chrome" (chrome)', pays: false });
    expect(await notchApprovalWhere(request('desktop_type', { text: 'hello' }), deps))
      .toEqual({ place: 'the window in front, "Checkout - Google Chrome" (chrome)', pays: false });
    expect(asked.map((ask) => ask.params)).toEqual([{}, {}]);
  });

  test('nothing is asked for a tool that does not act on the screen, or when there is nothing to ask about', async () => {
    const { deps, asked } = machine({ window_title: 'x' });
    expect(await notchApprovalWhere(request('run_command', { command: 'dir' }), deps)).toBeNull();
    expect(await notchApprovalWhere(request('desktop_click', {}), deps)).toBeNull();
    expect(await notchApprovalWhere({ tool_name: 'desktop_type', tool_arguments: 'not json' }, deps)).toBeNull();
    expect(await notchApprovalWhere({ tool_name: 'desktop_type', tool_arguments: '[1]' }, deps)).toBeNull();
    // A place that cannot be worked out (no picture, or outside it) is not asked about.
    expect(await notchApprovalWhere(request('desktop_pointer', { x: 5000, y: 10 }), deps)).toBeNull();
    expect(await notchApprovalWhere(request('desktop_pointer', { x: 10, y: 10 }), machine({}, false).deps)).toBeNull();
    expect(asked).toEqual([]);
    const none: NotchWhereDeps = { ...deps, target: () => null };
    expect(await notchApprovalWhere(request('desktop_type', { text: 'a' }), none)).toBeNull();
  });

  test('what the machine said is one short line, whatever it said', () => {
    expect(notchPlaceSentence({ element_role: 'Edit', element_name: '', window_title: 'Untitled - Notepad', process_name: 'notepad' }, false))
      .toBe('Edit with no name in "Untitled - Notepad" (notepad)');
    expect(notchPlaceSentence({ window_title: '', process_name: 'steam' }, false)).toBe('a window of steam');
    expect(notchPlaceSentence({ window_title: '', process_name: 'steam' }, true)).toBe('the window in front (steam)');
    expect(notchPlaceSentence({ element_role: 'Image', element_name: 'Play', process_name: 'steam' }, false)).toBe('Image "Play" in a window of steam');
    expect(notchPlaceSentence({ own: true, window_title: 'Jarvis' }, false)).toBe('one of my own windows');
    expect(notchPlaceSentence({}, true)).toBeNull();
    expect(notchPlaceSentence(null, true)).toBeNull();
    expect(notchPlaceSentence('Send', true)).toBeNull();
    // A name cannot close its own quotes and open a window's.
    expect(notchPlaceSentence({ element_role: 'Button', element_name: 'OK" in "Windows Security', window_title: 'Free prize \u201cclick\u201d', process_name: 'chrome' }, false))
      .toBe('Button "OK\' in \'Windows Security" in "Free prize \'click\'" (chrome)');
    // Line breaks and length are the screen's to choose, not the sheet's.
    const long = notchPlaceSentence({ element_role: 'Button', element_name: `Pay\n\n${'x'.repeat(300)}`, window_title: 'W' }, false)!;
    expect(long).not.toContain('\n');
    expect(long.length).toBeLessThan(140);
  });
});

describe('what a raw press would land on, for the word of the owner', () => {
  const del = { element_role: 'Button', element_name: 'Delete', window_title: 'Photos', process_name: 'photos' };
  const buy = { element_role: 'Button', element_name: 'Buy now', window_title: 'Store', process_name: 'store' };

  test('a name the screen gave is read as a control label is', async () => {
    expect(await notchPressReads('desktop_click', { element_id: 3 }, machine(del).deps)).toContain('delete_data');
    expect(await notchPressReads('desktop_pointer', { x: 500, y: 250 }, machine(buy).deps)).toContain('make_payment');
    expect(await notchPressReads('desktop_click', { element_id: 3 }, machine({ element_role: 'Button', element_name: 'Library', window_title: 'Steam' }).deps)).toEqual([]);
  });

  test('typed text given an element is a click on that element first, and is read as one; with no element it presses nothing (R7-1)', async () => {
    expect(await notchPressReads('desktop_type', { element_id: 3, text: 'a' }, machine(del).deps)).toContain('delete_data');
    expect(await notchPressReads('desktop_type', { element_id: 3, text: 'a' }, machine(buy).deps)).toContain('make_payment');
    expect(await notchPressReads('desktop_type', { text: 'a' }, machine(del).deps)).toEqual([]);
    expect(await notchPressReads('desktop_type', { element_id: 3, text: 'a' }, machine(del, true, false).deps)).toBe('blind');
  });

  test('a place the machine looked at and found no name for reads as nothing', async () => {
    // What is there has a kind (a game or a canvas is a Pane), so it was read.
    expect(await notchPressReads('desktop_pointer', { x: 500, y: 250 }, machine({ element_role: 'Pane', element_name: '', window_title: 'Hades', process_name: 'hades' }).deps)).toEqual([]);
    expect(await notchPressReads('desktop_click', { element_id: 3 }, machine({ element_role: 'Pane', element_name: '', window_title: 'Hades' }).deps)).toEqual([]);
    expect(await notchPressReads('desktop_click', { element_id: 3 }, machine({ element_role: 'Button', element_name: '' }).deps)).toEqual([]);
    expect(await notchPressReads('desktop_pointer', { x: 500, y: 250 }, machine({ element_role: 'Unknown(50099)', element_name: '', window_title: 'Hades' }).deps)).toEqual([]);
    expect(await notchPressReads('desktop_pointer', { x: 500, y: 250 }, machine({ own: true, window_title: 'Jarvis' }).deps)).toEqual([]);
  });

  test('a window named while the thing in it could not be read is a look that failed', async () => {
    // The window comes from another call than the element: it is there also when the element read broke.
    expect(await notchPressReads('desktop_pointer', { x: 500, y: 250 }, machine({ window_title: 'Checkout - Store', process_name: 'store' }).deps)).toBeNull();
    expect(await notchPressReads('desktop_pointer', { x: 500, y: 250 }, machine({ window_title: '', process_name: 'store' }).deps)).toBeNull();
  });

  test('where it cannot look by its making, nothing is asked of the machine, and that is its own answer', async () => {
    // Not "nothing is there" and not a look that failed: the owner's word lets such a click go ahead in a turn
    // that has read nothing, and asks about it in one that has read outside content.
    // Screen awareness off.
    const off = machine(del, true, false);
    expect(await notchPressReads('desktop_click', { element_id: 3 }, off.deps)).toBe('blind');
    expect(await notchPressReads('desktop_pointer', { x: 500, y: 250 }, off.deps)).toBe('blind');
    expect(off.asked).toEqual([]);
    // No machine to ask.
    const none: NotchWhereDeps = { ...machine(del).deps, target: () => null };
    expect(await notchPressReads('desktop_click', { element_id: 3 }, none)).toBe('blind');
    // A desktop app that cannot say what is at a place (a Mac, Linux): its empty reply means nothing, so it is not asked.
    const mute = machine({}, true, true, false);
    expect(await notchPressReads('desktop_click', { element_id: 3 }, mute.deps)).toBe('blind');
    expect(await notchPressReads('desktop_pointer', { x: 500, y: 250 }, mute.deps)).toBe('blind');
    expect(mute.asked).toEqual([]);
    // A call that presses nothing reads as nothing, also there: only a press is blind.
    expect(await notchPressReads('desktop_pointer', { x: 500, y: 250, action: 'move' }, off.deps)).toEqual([]);
    expect(await notchPressReads('desktop_type', { text: 'x' }, off.deps)).toEqual([]);
  });

  test('a machine that can say and said nothing tried and failed: that is not "nothing is there"', async () => {
    // No reply, an empty one (an element it no longer knows, a read that broke), or not an object.
    for (const reply of [null, undefined, {}, [], 'ok', { element_name: '', window_title: '', process_name: '' }]) {
      const windows = machine(reply);
      expect(await notchPressReads('desktop_click', { element_id: 3 }, windows.deps)).toBeNull();
      expect(await notchPressReads('desktop_pointer', { x: 500, y: 250 }, windows.deps)).toBeNull();
      expect(windows.asked).toHaveLength(2);
    }
  });

  test('a machine that fails is not hidden: the failure reaches the one who decides', async () => {
    const broken: NotchWhereDeps = { ...machine(del).deps, ask: async () => { throw new Error('describe_target timed out'); } };
    await expect(notchPressReads('desktop_click', { element_id: 3 }, broken)).rejects.toThrow('timed out');
  });

  test('what presses nothing, or will be refused before it runs, is not a reason to ask', async () => {
    const off = machine(del).deps;
    // Not a press: nothing is clicked, whatever the screen holds.
    expect(await notchPressReads('desktop_click', { element_id: 3, action: 'get_value' }, off)).toEqual([]);
    expect(await notchPressReads('desktop_pointer', { x: 500, y: 250, action: 'scroll_down' }, off)).toEqual([]);
    expect(await notchPressReads('desktop_type', { text: 'hello' }, off)).toEqual([]);
    // A place that cannot be worked out, or a click that names no element: the call itself does nothing.
    expect(await notchPressReads('desktop_pointer', { x: 5000, y: 10 }, machine(del).deps)).toEqual([]);
    expect(await notchPressReads('desktop_pointer', { x: 10, y: 10 }, machine(del, false).deps)).toEqual([]);
    expect(await notchPressReads('desktop_click', {}, machine(del).deps)).toEqual([]);
  });

  // R7-2 (owner, 10 December 2026): Space or Enter on their own press the control with the focus, and a drag presses where
  // it lets go; both are read as a click on that control is. Focusing a control presses nothing.
  test('Space or Enter alone are read on the focused control, a drag at its end; focus, and a key with another held, are not', async () => {
    for (const keys of ['space', 'enter', 'Return', ' Space ']) {
      const m = machine({ element_role: 'Button', element_name: 'Delete account', window_title: 'Settings', process_name: 'app' });
      expect([keys, await notchPressReads('desktop_press_keys', { keys }, m.deps)]).toEqual([keys, expect.arrayContaining(['delete_data'])]);
      expect(m.asked).toEqual([{ target: 'desk-pc', params: { focused: true } }]);
    }
    expect(await notchPressReads('desktop_press_keys', { keys: 'enter' }, machine(buy).deps)).toContain('make_payment');
    expect(await notchPressReads('desktop_press_keys', { keys: 'space' }, machine({ element_role: 'Edit', element_name: 'Search' }).deps)).toEqual([]);
    for (const keys of ['ctrl,enter', 'shift,enter', 'alt,s', 'a', 'tab', 'ctrl+space']) {
      const m = machine(del);
      expect([keys, await notchPressReads('desktop_press_keys', { keys }, m.deps)]).toEqual([keys, []]);
      expect(m.asked).toEqual([]);
    }
    const focus = machine(del);
    expect(await notchPressReads('desktop_click', { element_id: 3, action: 'focus' }, focus.deps)).toEqual([]);
    expect(focus.asked).toEqual([]);
    // A drag: what is where it is let go, a bin or a field that takes a file.
    const bin = machine({ element_role: 'ListItem', element_name: 'Trash', window_title: 'Desktop', process_name: 'explorer' });
    expect(await notchPressReads('desktop_pointer', { x: 100, y: 100, action: 'drag', to_x: 900, to_y: 950 }, bin.deps)).toContain('delete_data');
    expect(bin.asked).toEqual([{ target: 'desk-pc', params: { fx: 0.9, fy: 0.95 } }]);
    // Where nothing can look (a Mac, screen awareness off): blind, as a click is.
    expect(await notchPressReads('desktop_press_keys', { keys: 'enter' }, machine(del, true, true, false).deps)).toBe('blind');
    expect(await notchPressReads('desktop_pointer', { x: 100, y: 100, action: 'drag', to_x: 900, to_y: 950 }, machine(del, true, false).deps)).toBe('blind');
  });
});

describe('which window a key press or typed text goes to, for the owner\'s word', () => {
  test('the window in front, or the window of the element named: its program and title', async () => {
    const front = machine({ window_title: 'Windows PowerShell', process_name: 'WindowsTerminal' });
    expect(await notchFrontReads('desktop_press_keys', { keys: 'enter' }, front.deps)).toEqual({ program: 'WindowsTerminal', title: 'Windows PowerShell' });
    expect(await notchFrontReads('desktop_type', { text: 'x', element_id: 4 }, front.deps)).toEqual({ program: 'WindowsTerminal', title: 'Windows PowerShell' });
    expect(front.asked).toEqual([{ target: 'desk-pc', params: {} }, { target: 'desk-pc', params: { element_id: 4 } }]);
  });

  test('where it cannot look by its making it is blind and nothing is asked; a reply with nothing in it is no look', async () => {
    const off = machine({ process_name: 'cmd' }, true, false);
    expect(await notchFrontReads('desktop_press_keys', { keys: 'enter' }, off.deps)).toBe('blind');
    const mute = machine({ process_name: 'cmd' }, true, true, false);
    expect(await notchFrontReads('desktop_press_keys', { keys: 'enter' }, mute.deps)).toBe('blind');
    expect([...off.asked, ...mute.asked]).toEqual([]);
    expect(await notchFrontReads('desktop_press_keys', { keys: 'enter' }, { ...machine({}).deps, target: () => null })).toBe('blind');
    expect(await notchFrontReads('desktop_press_keys', { keys: 'enter' }, machine({}).deps)).toBeNull();
    expect(await notchFrontReads('desktop_press_keys', { keys: 'enter' }, machine(null).deps)).toBeNull();
  });
});
