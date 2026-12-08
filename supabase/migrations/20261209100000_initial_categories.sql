-- Initial product categories (production data, not samples). They match the categories shown on
-- the homepage. Administrators can add, rename or remove categories later in the dashboard.
insert into public.product_categories (name, slug, description) values
  ('Business', 'business', 'Launch, run and scale a business.'),
  ('Artificial Intelligence', 'artificial-intelligence', 'AI tools, prompts and automated workflows.'),
  ('Personal Finance', 'personal-finance', 'Budgeting, debt, saving and investing systems.'),
  ('Real Estate', 'real-estate', 'Property investing and real estate playbooks.'),
  ('Marketing', 'marketing', 'Audience growth, content and sales funnels.'),
  ('Digital Skills', 'digital-skills', 'Practical skills for working and earning online.')
on conflict (slug) do nothing;
