<?php
// Test only: what a web server would do. A file as it is, everything else to WordPress.
$shop_root = $_SERVER['DOCUMENT_ROOT'];
$shop_path = rawurldecode( (string) parse_url( $_SERVER['REQUEST_URI'], PHP_URL_PATH ) );
if ( is_dir( $shop_root . $shop_path ) ) {
	$shop_path = rtrim( $shop_path, '/' ) . '/index.php';
}
if ( '/index.php' !== $shop_path && false === strpos( $shop_path, '..' ) && is_file( $shop_root . $shop_path ) && '.php' !== substr( $shop_path, -4 ) ) {
	return false;
}
if ( '.php' !== substr( $shop_path, -4 ) || ! is_file( $shop_root . $shop_path ) ) {
	$shop_path = '/index.php';
}
$_SERVER['SCRIPT_NAME']     = $shop_path;
$_SERVER['PHP_SELF']        = $shop_path;
$_SERVER['SCRIPT_FILENAME'] = $shop_root . $shop_path;
chdir( dirname( $shop_root . $shop_path ) );
require $shop_root . $shop_path;

