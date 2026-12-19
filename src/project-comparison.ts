import { resolveProfile } from "../shared/projects.mjs";
import type { ProjectState, Profile } from "../shared/projects.mjs";

export function compareProfiles(state: ProjectState, ids: string[]) {
  const profiles = [...new Set(ids)]
    .map((id) => state.profiles.find((profile) => profile.id === id))
    .filter((profile): profile is Profile => !!profile);
  if (profiles.length < 2 || profiles.length > 4)
    throw new Error("请选择 2–4 个方案。");
  const indexes = profiles.map(profile => {
    const resolved = resolveProfile(profile);
    return {
      variables: new Map(profile.variables.map(v => [v.key, v.value])),
      projects: new Map(profile.projects.map((project, i) => [project.code, { project, resolved: resolved[i] }])),
    };
  });
  const variables = [
    ...new Set(
      profiles.flatMap((profile) => profile.variables.map((row) => row.key)),
    ),
  ]
    .sort()
    .map((key) => {
      const values = indexes.map(index => index.variables.get(key));
      return {
        key,
        values,
        different: values.some((value) => value !== values[0]),
      };
    });
  const codes = [
    ...new Set(
      profiles.flatMap((profile) =>
        profile.projects.map((project) => project.code),
      ),
    ),
  ];
  const projects = codes.map((code) => {
    const values = indexes.map((index) => {
      const match = index.projects.get(code);
      if (!match) return null;
      const { project, resolved } = match;
      const missing = [
        ...new Set(
          [
            ...`${project.url}\n${project.query
              .filter((row) => row.enabled)
              .map((row) => row.key + "\n" + row.value)
              .join("\n")}`.matchAll(/\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g),
          ].map((match) => match[1]),
        ),
      ].filter((key) => !index.variables.has(key));
      return {
        name: project.name,
        description: project.description,
        group: project.group,
        template: project.url,
        query: project.query.map(({ key, value, enabled }) => ({
          key,
          value,
          enabled,
        })),
        ...resolved,
        missing,
      };
    });
    const first = JSON.stringify(values[0]);
    return { code, values, different: values.some((value, i) => i > 0 && JSON.stringify(value) !== first) };
  });
  return {
    profiles: profiles.map((profile) => ({
      id: profile.id,
      name: profile.name,
      description: profile.description,
      projects: profile.projects.length,
    })),
    variables,
    projects,
  };
}

export function comparisonIndex(report: ReturnType<typeof compareProfiles>) {
  const variables = report.variables.map(row => ({
    type: 'variable' as const, row, text: [row.key, ...row.values].join('\n').toLowerCase(),
  }));
  let missing = 0, addresses = 0, changed = 0;
  const projects = report.projects.map(row => {
    if (row.different) changed++;
    if (row.values.includes(null)) missing++;
    if (new Set(row.values.flatMap(v => v ? [v.url, v.template].join('\n') : [])).size > 1) addresses++;
    const fields = row.values.flatMap(v => v ? [
      v.name, v.group, v.description, v.template, v.url, ...v.missing,
      ...v.query.flatMap(q => [q.key, q.value]),
    ] : []);
    return { type: 'project' as const, row, text: [row.code, ...fields].join('\n').toLowerCase() };
  });
  return { changed, missing, addresses, variables: variables.filter(v => v.row.different).length, rows: [...variables, ...projects] };
}
