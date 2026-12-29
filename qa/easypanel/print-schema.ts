import templates from "../templates";

const template: any = templates.find((one) => one.slug === "mijascope");
const fields = Object.entries<any>(template.meta.schema.properties);
const input = Object.fromEntries(fields.map(([name, field]) => [name, field.default]));
console.log(JSON.stringify(template.generate(input), null, 2));
