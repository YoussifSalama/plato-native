import { employmentOf, professionOf } from './classify';

it('classifies the profession from the title', () => {
  expect(professionOf('Senior Frontend Developer')).toBe('engineering');
  expect(professionOf('Data Analyst')).toBe('data');
  expect(professionOf('Senior Product Designer')).toBe('design');
  expect(professionOf('Digital Marketing Specialist')).toBe('marketing');
  expect(professionOf('Accounts Payable Accountant')).toBe('finance');
  expect(professionOf('Customer Support Agent')).toBe('customer-support');
  expect(professionOf('Zookeeper')).toBe('other');
});

it('reads the employment type from the board text, then the title', () => {
  expect(employmentOf('Developer', 'full_time')).toBe('full_time');
  expect(employmentOf('Marketing Intern')).toBe('internship');
  expect(employmentOf('Graduate Software Engineer')).toBe('graduate');
  expect(employmentOf('Designer', 'Contract')).toBe('contract');
  expect(employmentOf('Part-time Accountant')).toBe('part_time');
  expect(employmentOf('Accountant')).toBeNull();
});
