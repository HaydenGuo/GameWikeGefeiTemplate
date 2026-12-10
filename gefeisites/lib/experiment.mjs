const LOCALE_ROOT_RE = /^\/[a-z]{2}(?:-[a-z]{2,4})?\/?$/i;

export function defaultGoalForPath(pagePath) {
  const normalized = String(pagePath || '/').trim() || '/';
  if (normalized === '/' || LOCALE_ROOT_RE.test(normalized)) return 'homepage_nav_click';
  return 'wiki_deep_read';
}

export function buildArmPatch({
  title,
  description,
  template,
  css,
  text,
  html,
  attr,
  hide,
  addClass,
  removeClass,
} = {}) {
  const patch = {};
  if (title !== undefined) patch.title = title;
  if (description !== undefined) patch.description = description;
  if (template !== undefined) patch.template = template;

  const content = {};
  if (css !== undefined && String(css).trim()) content.ab_css = String(css);

  const abPatch = {};
  if (text && typeof text === 'object' && Object.keys(text).length > 0) abPatch.text = text;
  if (html && typeof html === 'object' && Object.keys(html).length > 0) abPatch.html = html;
  if (attr && typeof attr === 'object' && Object.keys(attr).length > 0) abPatch.attr = attr;
  if (Array.isArray(hide) && hide.length > 0) abPatch.hide = hide;
  if (addClass && typeof addClass === 'object' && Object.keys(addClass).length > 0) abPatch.addClass = addClass;
  if (removeClass && typeof removeClass === 'object' && Object.keys(removeClass).length > 0) abPatch.removeClass = removeClass;
  if (Object.keys(abPatch).length > 0) {
    content.ab_patch = JSON.stringify(abPatch).replaceAll('</', '<\\/');
  }

  if (Object.keys(content).length > 0) patch.content = content;
  if (Object.keys(patch).length === 0) {
    throw new Error('Experiment arm patch must specify at least one change (title, description, template, css, or DOM patch)');
  }
  return patch;
}

export async function createExperiment(client, site, {
  key,
  path: pagePath,
  goal,
  hypothesis,
  minExposures,
  metric,
} = {}) {
  if (!key) throw new Error('Experiment key is required');
  if (!pagePath) throw new Error('Experiment path is required');
  const resolvedGoal = goal || defaultGoalForPath(pagePath);
  const args = {
    site,
    key,
    path: pagePath,
    goal: resolvedGoal,
    ...(hypothesis ? { hypothesis } : {}),
    ...(minExposures !== undefined ? { min_exposures: minExposures } : {}),
    ...(metric ? { metric } : {}),
  };
  return client.call('experiment_create', args);
}

export async function putExperimentArm(client, site, {
  key,
  arm,
  patch,
  note,
} = {}) {
  if (!key) throw new Error('Experiment key is required');
  if (!arm) throw new Error('Experiment arm name is required');
  if (!patch || typeof patch !== 'object' || Object.keys(patch).length === 0) {
    throw new Error('Experiment arm patch is required');
  }
  return client.call('experiment_arm_put', {
    site,
    key,
    arm,
    patch,
    ...(note ? { note } : {}),
  });
}

export async function listExperiments(client, site) {
  return client.call('experiment_list', { site });
}

export async function getExperimentReport(client, site, {
  experiment,
  period,
  goal,
  metric,
} = {}) {
  if (!experiment) throw new Error('Experiment key is required');
  return client.call('pvuv_report', {
    site,
    report: 'experiment',
    params: {
      experiment,
      ...(period ? { period } : {}),
      ...(goal ? { goal } : {}),
      ...(metric ? { metric } : {}),
    },
  });
}

export async function endExperiment(client, site, { key, result } = {}) {
  if (!key) throw new Error('Experiment key is required');
  if (!result || !String(result).trim()) throw new Error('Experiment result summary is required');
  return client.call('experiment_end', { site, key, result });
}
