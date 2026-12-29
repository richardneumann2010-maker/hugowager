import { moderateResult } from '../../../_lib/wagers.js';

export const onRequestPost = ({ request, env, params }) => moderateResult(request, env, params.id);
