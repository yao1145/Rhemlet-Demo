// Engine chunk labels are implementation details. The published reader and
// its byte gate must agree even if independently built packages mix prefixes.
export const optionalService = name => /^(?:rmd|rhm)-(math|html|highlight)-/.exec(name)?.[1];
export const isFullService = name => optionalService(name) !== undefined || /^(?:standard-views-|default-preset-)/.test(name);
