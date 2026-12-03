package com.csust.eyediagnosis.utils;

import com.fasterxml.jackson.core.JsonProcessingException;
import org.junit.jupiter.api.Test;

import java.io.StringWriter;
import java.util.LinkedHashMap;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class JsonUtilsTest {
    @Test
    void defaultProfileWritesNumericLongsAndNullsToBothTargets() throws Exception {
        var payload = new LinkedHashMap<String, Object>();
        payload.put("id", 9_007_199_254_740_993L);
        payload.put("body", null);
        StringWriter output = new StringWriter();

        JsonUtils.writeValue(output, payload);

        String expected = "{\"id\":9007199254740993,\"body\":null}";
        assertEquals(expected, JsonUtils.writeValueAsString(payload));
        assertEquals(expected, output.toString());
    }

    @Test
    void defaultTreeReadPreservesEmptyInputAndParseFailureSemantics() throws Exception {
        assertTrue(JsonUtils.readTree("").isMissingNode());
        assertEquals(2, JsonUtils.readTree("{\"x\":1,\"x\":2}").path("x").intValue());
        assertThrows(JsonProcessingException.class, () -> JsonUtils.readTree("{"));
    }
}
