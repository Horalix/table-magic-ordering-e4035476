import { supabase } from '@/integrations/supabase/client';
import { menuReadOptions, readMenu } from './menu-read';

// Both the menu home and a direct category link use these venue-scoped lists.
export const categoryList = {
  ...menuReadOptions,
  queryKey: ['categories'],
  queryFn: () => readMenu('categories', signal =>
    supabase.from('categories').select('*').order('sort_order').abortSignal(signal)),
};

export const sectionList = {
  ...menuReadOptions,
  queryKey: ['subcategories-all'],
  queryFn: () => readMenu('sections', signal =>
    supabase.from('subcategories').select('*').order('sort_order').abortSignal(signal)),
};
