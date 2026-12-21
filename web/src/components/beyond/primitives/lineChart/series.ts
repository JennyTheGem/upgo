/** The default description of a series: its range and its extremes. */
export function describeSeries(data: number[], format: (value: number) => string) {
    if (!data.length) return "No values.";
    if (data.length === 1) return `One value, ${format(data[0])}.`;
    const range = `${data.length} values, from ${format(data[0])} to ${format(data[data.length - 1])}`;
    return `${range}. Lowest ${format(Math.min(...data))}, highest ${format(Math.max(...data))}.`;
}

/** Monotone cubic: each tangent is limited by its neighbours, so no bend passes a point. */
export function pathOf(points: [number, number][], curve: "linear" | "smooth") {
    const [first, ...rest] = points;
    if (!first) return "";
    if (curve === "linear" || points.length < 3) return `M${first}` + rest.map((p) => ` L${p}`).join("");
    const slopes = points.slice(1).map(([x, y], i) => (y - points[i][1]) / (x - points[i][0]));
    const inner = slopes.slice(1).map((b, i) => {
        const a = slopes[i];
        return (Math.sign(a) + Math.sign(b)) * Math.min(Math.abs(a), Math.abs(b), Math.abs(a + b) / 4);
    });
    // The ends lean on their neighbour's tangent, so the first and last bends match the rest.
    const tangents = [(3 * slopes[0] - inner[0]) / 2, ...inner, (3 * slopes[slopes.length - 1] - inner[inner.length - 1]) / 2];
    return `M${first}` + rest.map(([x, y], i) => {
        const [x0, y0] = points[i];
        const dx = (x - x0) / 3;
        return ` C${x0 + dx},${y0 + dx * tangents[i]} ${x - dx},${y - dx * tangents[i + 1]} ${x},${y}`;
    }).join("");
}
