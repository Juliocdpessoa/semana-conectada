import { createMiddleware } from '@tanstack/react-start';
import { supabase } from '@/integrations/supabase/client';
import { singleFlight } from './access-single-flight';
import { submissionAuthHeaders } from './submission-auth-policy';

// Share an in-flight SDK session check only. Do not refresh explicitly, clear
// storage, edit generated auth files or fall back to a service-role credential.
const readSubmissionSession = singleFlight(() => supabase.auth.getSession());
export const requireSubmissionAuth = createMiddleware({ type: 'function' }).client(
  async ({ next }) => {
    const headers = await submissionAuthHeaders(readSubmissionSession);
    return next({ headers });
  },
);
