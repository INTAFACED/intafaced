package io.intafaced.fix;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import quickfix.DataDictionary;
import quickfix.FixVersions;
import quickfix.Message;
import quickfix.ValidationSettings;
import quickfix.field.AvgPx;
import quickfix.field.CumQty;
import quickfix.field.ExecType;
import quickfix.field.LastPx;
import quickfix.field.LastQty;
import quickfix.field.LeavesQty;
import quickfix.field.OrdStatus;
import quickfix.field.OrderID;

/**
 * A drop-copy client with UseDataDictionary=Y checks each ExecutionReport with DataDictionary.validate;
 * a missing CumQty, LeavesQty, AvgPx or OrderID makes it reject the report (#11610). The order's own
 * totals come on the wire from the book; svc-fix copies them and never derives them from this print.
 */
class DropCopyFillDictionaryTest {
    private static final String FILL =
            "{\"fillId\":\"fill-7\",\"orderId\":\"ord-1\",\"userId\":\"user-1\",\"marketId\":\"BTC/USDT\",\"side\":\"buy\","
                    + "\"price\":\"100.25\",\"qty\":\"1.50\",\"quoteAmount\":\"150.375\",\"feeAsset\":\"USDT\",\"feeAmount\":\"0.15\","
                    + "\"cumQty\":\"2.50\",\"leavesQty\":\"0.50\",\"avgPx\":\"100.15\","
                    + "\"sequence\":11,\"ts\":\"2026-09-18T00:00:00Z\",\"source\":\"rest\"}";

    private static DataDictionary dictionary(String beginString) throws Exception {
        return new DataDictionary(FixVersions.BEGINSTRING_FIX42.equals(beginString) ? "FIX42.xml" : "FIX44.xml");
    }

    @ParameterizedTest
    @ValueSource(strings = {FixVersions.BEGINSTRING_FIX42, FixVersions.BEGINSTRING_FIX44})
    void fillReportPassesTheClientsDictionaryWithTheOrdersOwnTotals(String beginString) throws Exception {
        DropCopyFill.ParseResult parsed = DropCopyFill.parse(FILL);
        assertEquals(true, parsed.ok, parsed.errorMessage);
        Message er = ExecutionReportFactory.fromFill(beginString, parsed.fill);
        assertDoesNotThrow(() -> dictionary(beginString).validate(er, true, new ValidationSettings()), er.toString());
        assertEquals("ord-1", er.getString(OrderID.FIELD));
        assertEquals("2.50", er.getString(CumQty.FIELD));
        assertEquals("0.50", er.getString(LeavesQty.FIELD));
        assertEquals("100.15", er.getString(AvgPx.FIELD));
        assertEquals("100.25", er.getString(LastPx.FIELD));
        assertEquals("1.50", er.getString(LastQty.FIELD));
    }

    @ParameterizedTest
    @ValueSource(strings = {FixVersions.BEGINSTRING_FIX42, FixVersions.BEGINSTRING_FIX44})
    void theFillThatLeavesNothingIsAFilledOrder(String beginString) throws Exception {
        DropCopyFill.ParseResult parsed = DropCopyFill.parse(FILL.replace("\"leavesQty\":\"0.50\"", "\"leavesQty\":\"0\""));
        assertEquals(true, parsed.ok, parsed.errorMessage);
        Message er = ExecutionReportFactory.fromFill(beginString, parsed.fill);
        assertDoesNotThrow(() -> dictionary(beginString).validate(er, true, new ValidationSettings()), er.toString());
        assertEquals(OrdStatus.FILLED, er.getChar(OrdStatus.FIELD));
        assertEquals(
                FixVersions.BEGINSTRING_FIX42.equals(beginString) ? ExecType.FILL : ExecType.TRADE,
                er.getChar(ExecType.FIELD));
        assertEquals("0", er.getString(LeavesQty.FIELD));
    }

    @ParameterizedTest
    @ValueSource(strings = {FixVersions.BEGINSTRING_FIX42, FixVersions.BEGINSTRING_FIX44})
    void theFillThatLeavesSomeIsAPartiallyFilledOrder(String beginString) throws Exception {
        Message er = ExecutionReportFactory.fromFill(beginString, DropCopyFill.parse(FILL).fill);
        assertEquals(OrdStatus.PARTIALLY_FILLED, er.getChar(OrdStatus.FIELD));
    }

    @ParameterizedTest
    @ValueSource(strings = {"cumQty", "leavesQty", "avgPx"})
    void aFillWithoutTheOrdersTotalIsRefusedByName(String key) {
        String raw = FILL.replaceFirst(",\"" + key + "\":\"[^\"]*\"", "");
        assertFalse(raw.contains("\"" + key + "\""), raw);
        DropCopyFill.ParseResult parsed = DropCopyFill.parse(raw);
        assertFalse(parsed.ok, raw);
        assertNull(parsed.fill, raw);
        assertEquals("dropcopy_order_totals_missing", parsed.errorCode, raw);
        assertEquals(true, parsed.errorMessage.contains(key), parsed.errorMessage);
    }

    @ParameterizedTest
    @ValueSource(strings = {"cumQty", "leavesQty", "avgPx"})
    void anOrderTotalAsAJsonNumberIsRefused(String key) {
        String raw = FILL.replaceFirst("\"" + key + "\":\"([^\"]*)\"", "\"" + key + "\":$1");
        DropCopyFill.ParseResult parsed = DropCopyFill.parse(raw);
        assertFalse(parsed.ok, raw);
        assertEquals("invalid_decimal", parsed.errorCode, raw);
    }

    @ParameterizedTest
    @ValueSource(strings = {"orderId", "marketId", "side"})
    void aFillWithoutTheFieldsTheReportRequiresIsRefusedByName(String key) {
        String raw = FILL.replaceFirst(",\"" + key + "\":\"[^\"]*\"", "").replaceFirst("\\{\"" + key + "\":\"[^\"]*\",", "{");
        assertFalse(raw.contains("\"" + key + "\""), raw);
        DropCopyFill.ParseResult parsed = DropCopyFill.parse(raw);
        assertFalse(parsed.ok, raw);
        assertEquals("dropcopy_execution_missing", parsed.errorCode, raw);
        assertEquals(true, parsed.errorMessage.contains(key), parsed.errorMessage);
    }
}
