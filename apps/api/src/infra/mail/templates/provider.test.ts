import { describe, expect, it } from 'vitest';
import { badgeRemovedMail } from './provider';

describe('badgeRemovedMail', () => {
  it('uses the SPEC subject and names the changed field', () => {
    const m = badgeRemovedMail({
      to: 'm@x.test',
      fullName: 'Marcus Bell',
      reason: 'business_name',
      link: 'http://x/dashboard/verification',
    });
    expect(m.subject).toBe("We're checking your documents again");
    expect(m.text).toContain('Hi Marcus,');
    expect(m.text).toContain('You changed your business name');
    expect(m.html).toContain('href="http://x/dashboard/verification"');
    expect(badgeRemovedMail({ to: 'm@x.test', fullName: 'M', reason: 'category', link: 'l' }).text).toContain(
      'your category',
    );
  });
});
