export default function dsv(delimiter: "," | "\t"): {
  parseRows(text: string): string[][];
  formatRows(rows: string[][]): string;
};
