package io.intafaced.fix;

final class Json {
    private Json() {}

    static String string(String value) {
        StringBuilder sb = new StringBuilder(value.length() + 2);
        sb.append('"');
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            switch (c) {
                case '\\' -> sb.append("\\\\");
                case '"' -> sb.append("\\\"");
                case '\n' -> sb.append("\\n");
                case '\r' -> sb.append("\\r");
                case '\t' -> sb.append("\\t");
                default -> sb.append(c);
            }
        }
        sb.append('"');
        return sb.toString();
    }

    /**
     * The raw JSON text of a top-level member of a JSON object, or null when the text is not an object or has no such
     * member. Strings are skipped whole, so a brace or a key name inside a string value is never read as structure.
     */
    static String member(String objectJson, String key) {
        if (objectJson == null) return null;
        String text = objectJson.trim();
        if (!text.startsWith("{") || !text.endsWith("}")) return null;
        int i = 1;
        while (i < text.length() - 1) {
            i = skipSpace(text, i);
            if (text.charAt(i) == ',') {
                i++;
                continue;
            }
            if (text.charAt(i) != '"') return null;
            int keyEnd = stringEnd(text, i);
            if (keyEnd < 0) return null;
            String name = unquote(text.substring(i, keyEnd + 1));
            i = skipSpace(text, keyEnd + 1);
            if (i >= text.length() || text.charAt(i) != ':') return null;
            int valueStart = skipSpace(text, i + 1);
            int valueEnd = valueEnd(text, valueStart);
            if (valueEnd < 0) return null;
            if (key.equals(name)) return text.substring(valueStart, valueEnd).trim();
            i = valueEnd;
        }
        return null;
    }

    /** A JSON string literal's value, or null when the text is not a plain string (escapes other than \\ and \" refuse). */
    static String unquote(String literal) {
        if (literal == null || literal.length() < 2 || literal.charAt(0) != '"' || literal.charAt(literal.length() - 1) != '"') return null;
        StringBuilder sb = new StringBuilder(literal.length());
        for (int i = 1; i < literal.length() - 1; i++) {
            char c = literal.charAt(i);
            if (c == '\\') {
                char next = literal.charAt(++i);
                if (next != '\\' && next != '"') return null;
                sb.append(next);
            } else {
                sb.append(c);
            }
        }
        return sb.toString();
    }

    private static int skipSpace(String text, int i) {
        while (i < text.length() && Character.isWhitespace(text.charAt(i))) i++;
        return i;
    }

    /** Index of the closing quote of the string starting at {@code start}, or -1. */
    private static int stringEnd(String text, int start) {
        for (int i = start + 1; i < text.length(); i++) {
            char c = text.charAt(i);
            if (c == '\\') i++;
            else if (c == '"') return i;
        }
        return -1;
    }

    /** Index just past the value starting at {@code start} (a string, an object, an array or a bare literal), or -1. */
    private static int valueEnd(String text, int start) {
        if (start >= text.length()) return -1;
        char first = text.charAt(start);
        if (first == '"') {
            int end = stringEnd(text, start);
            return end < 0 ? -1 : end + 1;
        }
        if (first == '{' || first == '[') {
            int depth = 0;
            for (int i = start; i < text.length(); i++) {
                char c = text.charAt(i);
                if (c == '"') {
                    i = stringEnd(text, i);
                    if (i < 0) return -1;
                } else if (c == '{' || c == '[') {
                    depth++;
                } else if (c == '}' || c == ']') {
                    depth--;
                    if (depth == 0) return i + 1;
                }
            }
            return -1;
        }
        int i = start;
        while (i < text.length() && text.charAt(i) != ',' && text.charAt(i) != '}') i++;
        return i;
    }
}
