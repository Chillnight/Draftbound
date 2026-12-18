// W7-GrammatikEngine: Minimaler JSON-Leser fuer die D1-Fixtures (nur Testcode, keine Crates), vorbehaltlich C0.
// Unterstuetzt: Objekte, Arrays, Strings mit Escapes (\uXXXX einschliesslich Ersatzpaare), ganze Zahlen, true, false, null.
// Gleitkommazahlen sind in den Fixtures nicht vorgesehen und werden abgelehnt. Komplexitaet O(n) je Dokument.
#[derive(Debug, Clone, PartialEq)]
pub enum Json {
    Null,
    Bool(bool),
    Num(i64),
    Str(String),
    Arr(Vec<Json>),
    Obj(Vec<(String, Json)>),
}

impl Json {
    /// Feld eines Objekts (erstes Vorkommen).
    pub fn get(&self, key: &str) -> Option<&Json> {
        match self {
            Json::Obj(v) => v.iter().find(|(k, _)| k == key).map(|(_, x)| x),
            _ => None,
        }
    }

    pub fn as_str(&self) -> Option<&str> {
        match self {
            Json::Str(s) => Some(s),
            _ => None,
        }
    }

    pub fn as_i64(&self) -> Option<i64> {
        match self {
            Json::Num(n) => Some(*n),
            _ => None,
        }
    }

    pub fn as_arr(&self) -> Option<&[Json]> {
        match self {
            Json::Arr(v) => Some(v),
            _ => None,
        }
    }

    pub fn as_bool(&self) -> Option<bool> {
        match self {
            Json::Bool(b) => Some(*b),
            _ => None,
        }
    }
}

/// Liest ein vollstaendiges JSON-Dokument. Restzeichen nach dem Wert sind ein Fehler.
pub fn parse(text: &str) -> Result<Json, String> {
    let mut p = Parser {
        b: text.as_bytes(),
        i: 0,
    };
    let v = p.value()?;
    p.ws();
    if p.i != p.b.len() {
        return Err(format!("JSON: Restzeichen ab Byte {}", p.i));
    }
    Ok(v)
}

struct Parser<'a> {
    b: &'a [u8],
    i: usize,
}

impl Parser<'_> {
    fn ws(&mut self) {
        while let Some(c) = self.b.get(self.i) {
            if matches!(c, b' ' | b'\t' | b'\n' | b'\r') {
                self.i += 1;
            } else {
                break;
            }
        }
    }

    fn expect(&mut self, c: u8) -> Result<(), String> {
        self.ws();
        if self.b.get(self.i) == Some(&c) {
            self.i += 1;
            Ok(())
        } else {
            Err(format!(
                "JSON: erwartet '{}' bei Byte {}",
                c as char, self.i
            ))
        }
    }

    fn value(&mut self) -> Result<Json, String> {
        self.ws();
        match self.b.get(self.i).copied() {
            Some(b'{') => self.object(),
            Some(b'[') => self.array(),
            Some(b'"') => Ok(Json::Str(self.string()?)),
            Some(b't') => self.literal("true", Json::Bool(true)),
            Some(b'f') => self.literal("false", Json::Bool(false)),
            Some(b'n') => self.literal("null", Json::Null),
            Some(c) if c == b'-' || c.is_ascii_digit() => self.number(),
            _ => Err(format!("JSON: unerwarteter Wert bei Byte {}", self.i)),
        }
    }

    fn literal(&mut self, word: &str, v: Json) -> Result<Json, String> {
        if self.b.get(self.i..self.i + word.len()) == Some(word.as_bytes()) {
            self.i += word.len();
            Ok(v)
        } else {
            Err(format!("JSON: Literal erwartet bei Byte {}", self.i))
        }
    }

    fn number(&mut self) -> Result<Json, String> {
        let start = self.i;
        if self.b.get(self.i) == Some(&b'-') {
            self.i += 1;
        }
        let digits_start = self.i;
        while self.b.get(self.i).is_some_and(|c| c.is_ascii_digit()) {
            self.i += 1;
        }
        if self.i == digits_start {
            return Err(format!("JSON: Ziffern erwartet bei Byte {}", start));
        }
        if matches!(self.b.get(self.i), Some(b'.') | Some(b'e') | Some(b'E')) {
            return Err(format!(
                "JSON: Gleitkommazahl nicht unterstuetzt bei Byte {}",
                start
            ));
        }
        let text = std::str::from_utf8(&self.b[start..self.i])
            .map_err(|_| "JSON: Zahl kein UTF-8".to_string())?;
        text.parse::<i64>()
            .map(Json::Num)
            .map_err(|_| format!("JSON: Zahl ungueltig bei Byte {}", start))
    }

    fn hex4(&mut self) -> Result<u32, String> {
        let s = self
            .b
            .get(self.i..self.i + 4)
            .ok_or("JSON: \\u unvollstaendig")?;
        let t = std::str::from_utf8(s).map_err(|_| "JSON: \\u kein UTF-8".to_string())?;
        let v = u32::from_str_radix(t, 16).map_err(|_| "JSON: \\u kein Hex".to_string())?;
        self.i += 4;
        Ok(v)
    }

    fn string(&mut self) -> Result<String, String> {
        self.expect(b'"')?;
        let mut out: Vec<u8> = Vec::new();
        loop {
            let Some(c) = self.b.get(self.i).copied() else {
                return Err("JSON: String nicht geschlossen".to_string());
            };
            self.i += 1;
            match c {
                b'"' => break,
                b'\\' => {
                    let Some(e) = self.b.get(self.i).copied() else {
                        return Err("JSON: Escape unvollstaendig".to_string());
                    };
                    self.i += 1;
                    let ch: char = match e {
                        b'"' => '"',
                        b'\\' => '\\',
                        b'/' => '/',
                        b'b' => '\u{8}',
                        b'f' => '\u{c}',
                        b'n' => '\n',
                        b'r' => '\r',
                        b't' => '\t',
                        b'u' => {
                            let hi = self.hex4()?;
                            if (0xD800..0xDC00).contains(&hi) {
                                if self.b.get(self.i..self.i + 2) != Some(b"\\u") {
                                    return Err("JSON: Ersatzpaar unvollstaendig".to_string());
                                }
                                self.i += 2;
                                let lo = self.hex4()?;
                                let cp = 0x10000
                                    + ((hi - 0xD800) << 10)
                                    + (lo.wrapping_sub(0xDC00) & 0x3FF);
                                char::from_u32(cp).ok_or("JSON: Ersatzpaar ungueltig")?
                            } else {
                                char::from_u32(hi).ok_or("JSON: \\u ungueltig")?
                            }
                        }
                        _ => {
                            return Err(format!("JSON: unbekannter Escape bei Byte {}", self.i - 1))
                        }
                    };
                    let mut buf = [0u8; 4];
                    out.extend_from_slice(ch.encode_utf8(&mut buf).as_bytes());
                }
                _ => out.push(c),
            }
        }
        String::from_utf8(out).map_err(|_| "JSON: String kein UTF-8".to_string())
    }

    fn array(&mut self) -> Result<Json, String> {
        self.expect(b'[')?;
        let mut v = Vec::new();
        self.ws();
        if self.b.get(self.i) == Some(&b']') {
            self.i += 1;
            return Ok(Json::Arr(v));
        }
        loop {
            v.push(self.value()?);
            self.ws();
            match self.b.get(self.i).copied() {
                Some(b',') => self.i += 1,
                Some(b']') => {
                    self.i += 1;
                    return Ok(Json::Arr(v));
                }
                _ => return Err(format!("JSON: ',' oder ']' erwartet bei Byte {}", self.i)),
            }
        }
    }

    fn object(&mut self) -> Result<Json, String> {
        self.expect(b'{')?;
        let mut v = Vec::new();
        self.ws();
        if self.b.get(self.i) == Some(&b'}') {
            self.i += 1;
            return Ok(Json::Obj(v));
        }
        loop {
            self.ws();
            let k = self.string()?;
            self.expect(b':')?;
            let x = self.value()?;
            v.push((k, x));
            self.ws();
            match self.b.get(self.i).copied() {
                Some(b',') => self.i += 1,
                Some(b'}') => {
                    self.i += 1;
                    return Ok(Json::Obj(v));
                }
                _ => return Err(format!("JSON: ',' oder '}}' erwartet bei Byte {}", self.i)),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{parse, Json};

    #[test]
    fn liest_objekte_arrays_und_escapes() {
        let v = parse(r#"{"a": [1, -2, true, null], "b": "x\"yä😀\n"}"#).expect("gueltiges JSON");
        assert_eq!(v.get("a").and_then(Json::as_arr).map(|a| a.len()), Some(4));
        assert_eq!(v.get("b").and_then(Json::as_str), Some("x\"yä😀\n"));
    }

    #[test]
    fn lehnt_fehlerhafte_dokumente_ab() {
        assert!(parse("{\"a\": 1.5}").is_err());
        assert!(parse("[1,]").is_err());
        assert!(parse("{} x").is_err());
        assert!(parse("\"ungeschlossen").is_err());
    }
}
