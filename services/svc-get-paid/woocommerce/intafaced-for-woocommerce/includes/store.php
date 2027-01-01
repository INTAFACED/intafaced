<?php
/**
 * One order at a time, all or nothing, and what we remember on an order.
 *
 * @package Intafaced
 */

namespace Intafaced;

use Automattic\WooCommerce\Caches\OrderCache;
use Automattic\WooCommerce\Utilities\OrderUtil;

defined( 'ABSPATH' ) || exit;

/** Somebody else is working on this order right now. */
final class Busy extends \RuntimeException {}

final class Store {

	const RECORD = '_intafaced';
	/** When to ask INTAFACED again by ourselves, in Unix seconds. */
	const NEXT = '_intafaced_next';

	/** @var array<int,true> */
	private static $held = array();

	/**
	 * Runs `$work` while no other request works on this order. The lock belongs to the database connection, so the database frees it
	 * when the process dies. Without such a lock nothing runs.
	 */
	public static function locked( int $order_id, int $wait, callable $work ) {
		global $wpdb;
		if ( isset( self::$held[ $order_id ] ) ) {
			return $work();
		}
		// Named locks are shared by every database on the server.
		$name = 'intafaced_' . md5( DB_NAME . '|' . $wpdb->prefix . '|' . $order_id );
		if ( '1' !== (string) $wpdb->get_var( $wpdb->prepare( 'SELECT GET_LOCK(%s, %d)', $name, $wait ) ) ) {
			throw new Busy( "Order $order_id is busy." );
		}
		self::$held[ $order_id ] = true;
		try {
			return $work();
		} finally {
			unset( self::$held[ $order_id ] );
			$wpdb->get_var( $wpdb->prepare( 'SELECT RELEASE_LOCK(%s)', $name ) );
		}
	}

	/** Whether this very request is working on the order. */
	public static function is_held( int $order_id ): bool {
		return isset( self::$held[ $order_id ] );
	}

	/**
	 * Everything `$work` changes in the database becomes true at once, or not at all when it fails, the process dies, or the database
	 * gave up on one of its changes (WordPress and WooCommerce don't notice that by themselves).
	 */
	public static function all_or_nothing( callable $work ): void {
		global $wpdb;
		$lost  = false;
		$watch = static function ( $query ) use ( &$lost ) {
			global $wpdb;
			// Here `last_error` still belongs to the query before. Deadlocks and lock timeouts end with these words.
			$lost = $lost || false !== strpos( (string) $wpdb->last_error, 'try restarting transaction' );
			return $query;
		};
		// With autocommit off, what runs after a deadlock is undone too, instead of being kept alone.
		$wpdb->query( 'SET autocommit = 0' );
		wc_transaction_query( 'start', true );
		$wpdb->query( 'SAVEPOINT intafaced' );
		add_filter( 'query', $watch );
		$kept = false;
		try {
			$work();
			// The savepoint is gone if anything ended our transaction early or the connection was replaced.
			$whole = false !== $wpdb->query( 'RELEASE SAVEPOINT intafaced' );
			if ( $whole && ! $lost ) {
				wc_transaction_query( 'commit', true );
				$kept = '' === (string) $wpdb->last_error;
			}
			if ( ! $kept ) {
				throw new \RuntimeException( 'The database did not keep the change. It will be made again.' );
			}
		} finally {
			remove_filter( 'query', $watch );
			if ( ! $kept ) {
				wc_transaction_query( 'rollback', true );
			}
			$wpdb->query( 'SET autocommit = 1' );
		}
	}

	/** The order as the database has it now, not as this request or a cache remembers it. */
	public static function fresh( int $order_id ): ?\WC_Order {
		self::forget( $order_id );
		$order = wc_get_order( $order_id );
		if ( ! $order instanceof \WC_Order ) {
			return null;
		}
		$order->read_meta_data( true );
		return $order;
	}

	public static function forget( int $order_id ): void {
		clean_post_cache( $order_id );
		\WC_Cache_Helper::invalidate_cache_group( 'orders' );
		wc_get_container()->get( OrderCache::class )->remove( $order_id );
		$orders = \WC_Data_Store::load( 'order' );
		if ( $orders->has_callable( 'clear_cached_data' ) ) {
			$orders->clear_cached_data( array( $order_id ) );
		}
	}

	/**
	 * What we remember: `attempt`, `reference`, `body` (what was asked), `amount`, `made`; then `code`, `url`, `before` once INTAFACED
	 * answered; then `version`, `state`, `received`, `returned` as last applied; `paid` once we completed the payment; `held_from`, the
	 * status to go back to; `asked` once a person has to decide; `earlier`, the payment requests this one replaced; `lost` when
	 * INTAFACED doesn't know it any more; `told` once it has heard that the shop cancelled.
	 */
	public static function record( \WC_Order $order ): ?array {
		$record = $order->get_meta( self::RECORD );
		// A copied order brings its original's record along.
		return is_array( $record ) && ( $record['order'] ?? 0 ) === $order->get_id() ? $record : null;
	}

	public static function save( \WC_Order $order, array $record, ?int $next = null ): void {
		$order->update_meta_data( self::RECORD, $record );
		if ( null !== $next ) {
			$order->update_meta_data( self::NEXT, (string) $next );
		}
		$order->save_meta_data();
	}

	/** Orders to ask about, the longest overdue first. */
	public static function due( int $limit ): array {
		global $wpdb;
		list( $table, $id ) = self::meta_table();
		// Seconds have ten digits until the year 2286, so text order is time order, and the index helps.
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		$sql = $wpdb->prepare( "SELECT $id FROM $table WHERE meta_key = %s AND meta_value <= %s ORDER BY meta_value LIMIT %d", self::NEXT, (string) time(), $limit );
		return array_map( 'intval', $wpdb->get_col( $sql ) ); // phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared
	}

	/** Without loading the order, so it also works for one that WooCommerce can't load any more. */
	public static function postpone( int $order_id, int $seconds ): void {
		global $wpdb;
		list( $table, $id ) = self::meta_table();
		$wpdb->update( $table, array( 'meta_value' => (string) ( time() + $seconds ) ), array( $id => $order_id, 'meta_key' => self::NEXT ) ); // phpcs:ignore WordPress.DB.SlowDBQuery
	}

	public static function stop_asking( int $order_id ): void {
		global $wpdb;
		list( $table, $id ) = self::meta_table();
		$wpdb->delete( $table, array( $id => $order_id, 'meta_key' => self::NEXT ) ); // phpcs:ignore WordPress.DB.SlowDBQuery
		self::forget( $order_id );
	}

	/** WooCommerce keeps orders in tables of its own, or as posts in shops that haven't changed over. */
	private static function meta_table(): array {
		global $wpdb;
		return OrderUtil::custom_orders_table_usage_is_enabled() ? array( OrderUtil::get_table_for_order_meta(), 'order_id' ) : array( $wpdb->postmeta, 'post_id' );
	}
}

